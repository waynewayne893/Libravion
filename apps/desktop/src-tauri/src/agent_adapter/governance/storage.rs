use super::*;

impl Planner {
    // Compare the chosen recommendation again under the write lock. Stale
    // results never silently switch to another runtime.
    pub fn reserve(&self, db: &mut Connection, expected: &Decision) -> Result<()> {
        let a = expected.intent.as_ref().ok_or("blocked")?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let fresh = self.decide(&tx, a.task, None)?;
        let c = fresh.recommended.as_ref().ok_or("no longer eligible")?;
        ensure(expected.policy_version == fresh.policy_version && encode(&fresh.intent)? == encode(&expected.intent)?
                && encode(&fresh.recommended)? == encode(&expected.recommended)?, "stale recommendation")?;
        let pool = c.pool.as_ref().ok_or("pool missing")?;
        let o = &self.jobs[&a.task].offers[&a.runtime];
        let expires = o.valid_until.min(pool.valid_until.ok_or("missing observation")?);
        ledger::preflight(&tx, &o.intent, &o.resource, &self.jobs[&a.task].observed)?;
        ensure(tx.execute("INSERT INTO reservations(dispatch,instance,task,fingerprint,pool,units,policy,revision,expires,plan)
            SELECT ?,?,?,?,?,?,?,?,?,? WHERE unixepoch()<?",
                params![a.dispatch, o.intent.instance, a.task, a.fingerprint, a.pool, a.units, fresh.policy_version,
                    pool.revision, expires, encode(c)?, expires])? == 1, "expired reservation")?;
        tx.commit()?;
        Ok(())
    }

    /// Explicit native M4 claim, no Start and no change of recipient.
    pub fn claim_reserved(&self, db: &mut Connection, task: i64, runtime: &RuntimeId) -> Result<m4::Binding> {
        let job = self.jobs.get(&task).ok_or("missing job")?;
        let o = job.offers.get(runtime).ok_or("missing offer")?;
        ensure(o.intent.task == task && o.intent.runtime == runtime.as_str(), "intent mismatch")?;
        ledger::claim_inner(db, &o.intent, &o.resource, &job.observed, Some(self))
    }
}

// Within M4's IMMEDIATE transaction, before epoch CAS. A later failure
// (including a uniqueness conflict) rolls the reservation back as well.
pub(crate) fn bind(db: &Connection, i: &m4::Intent, fp: &str, planner: Option<&Planner>) -> Result<()> {
    // Pool IDs on the legacy Resource are caller-supplied. Once configured,
    // an invented unmanaged pool name must not bypass the registry.
    let Some(host) = planner else {
        return ensure(!db.query_row("SELECT EXISTS(SELECT 1 FROM pool_limits)",
                [], |r| r.get(0))?, "managed workspace requires reservation");
    };
    let d = host.decide(db, i.task, Some(&i.dispatch))?;
    let a = d.intent.ok_or("reservation blocked")?;
    ensure(a.fingerprint == fp && a.dispatch == i.dispatch, "assignment changed")?;
    let chosen = d.recommended.ok_or("candidate missing")?;
    let pool = chosen.pool.ok_or("pool missing")?;
    ensure(db.execute("UPDATE reservations SET state='bound',changed=unixepoch()
        WHERE state='reserved' AND dispatch=? AND instance=? AND task=? AND fingerprint=? AND pool=? AND units=?
        AND policy=? AND revision=? AND expires>unixepoch() AND json_extract(plan,'$.pool.samples')=json(?)
        AND json_extract(plan,'$.offer_digest')=?",
            params![i.dispatch, i.instance, i.task, fp, a.pool, a.units, d.policy_version, pool.revision, encode(&pool.samples)?, chosen.offer_digest])? == 1,
        "reservation stale or mismatched")
}

pub fn cancel_unstarted(db: &mut Connection, dispatch: &str, fingerprint: &str, reason: &str) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure(label(reason) && tx.execute("UPDATE reservations SET state='cancelled',reason=?1,changed=unixepoch()
        WHERE dispatch=?2 AND fingerprint=?3 AND state='reserved' AND NOT EXISTS
        (SELECT 1 FROM attempts a WHERE a.dispatch=?2 OR a.instance=reservations.instance OR
          (a.task=reservations.task AND a.ownership!='RELEASED'))", params![reason, dispatch, fingerprint])? == 1, "not cancellable")?;
    tx.commit()?;
    Ok(())
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Usage {
    pub started: Option<i64>,
    pub ended: Option<i64>,
    pub tokens: Option<u64>,
    pub cost_micros: Option<u64>,
    pub interventions: Option<u32>,
    pub rework: Option<u32>,
    pub tests: Option<bool>,
    pub delivery: Option<String>,
    pub failure: Option<String>,
    pub source: Source,
    pub evidence: String,
}

pub fn record_usage(db: &Connection, dispatch: &str, u: &Usage) -> Result<()> {
    let now = clock(db)?;
    ensure(label(&u.evidence) && [u.started, u.ended].into_iter().flatten().all(|t| t >= 0 && t <= now)
            && u.started.zip(u.ended).is_none_or(|(s, e)| s <= e), "invalid usage")?;
    ensure(db.execute("INSERT INTO usage_records(dispatch,body)
        SELECT dispatch,? FROM reservations JOIN attempts USING(dispatch,instance,task)
        WHERE dispatch=? AND state IN ('bound','settled')", params![encode(u)?, dispatch])? == 1, "unknown execution")
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Query {
    Pools {}, Quota { pool: PoolId }, Agents { task: i64 }, Policy {}, Evaluate { task: i64 },
    Reservations { task: i64 }, Usage { task: i64 },
}

fn rows(db: &Connection, sql: &str, key: impl rusqlite::ToSql) -> Result<Value> {
    let mut q = db.prepare(sql)?;
    let mut out = vec![];
    for s in q.query_map([key], |r| r.get::<_, String>(0))? { out.push(serde_json::from_str::<Value>(&s?)?); }
    Ok(Value::Array(out))
}

impl Planner {
    pub fn query(&self, db: &mut Connection, q: Query) -> Result<Value> {
        let tx = db.transaction()?;
        let db = &*tx;
        let now = clock(db)?;
        let data = match q {
            Query::Evaluate { task } => serde_json::to_value(self.decide(db, task, None)?)?,
            Query::Policy {} => policy(db)?.map(|(version, body)| json!({ "version": version, "policy": body })).unwrap_or(Value::Null),
            Query::Pools {} => {
                let mut pools = vec![];
                let mut q = db.prepare("SELECT pool FROM pool_limits ORDER BY pool")?;
                for id in q.query_map([], |r| r.get::<_, String>(0))? {
                    pools.push(pool::snapshot(db, &PoolId::new(id?)?, now, None, None)?);
                }
                json!(pools)
            }
            Query::Quota { pool } => rows(db, "SELECT json_object('id',id,'sample',json(body)) FROM quota_samples WHERE pool=? ORDER BY id", pool.as_str())?,
            Query::Agents { task } => {
                let mut agents = vec![];
                for r in self.hub.registry().runtimes() {
                    let offer = self.jobs.get(&task).and_then(|j| j.offers.get(&r.id));
                    let state = offer.filter(|o| o.valid_until > now && o.account == r.account_id && o.resource.agent == r.agent_id.as_str())
                        .map(|o| o.resource.availability.clone()).unwrap_or(m4::Availability::Unknown);
                    agents.push(json!({ "runtime": r, "availability": state }));
                }
                json!(agents)
            }
            Query::Reservations { task } => rows(db, "SELECT json_object('dispatch',h.dispatch,'instance',h.instance,'pool',pool,
                     'units',units,'state',state,'expires',expires,'reason',reason,'policy',policy,'created',h.created,'changed',changed,
                    'plan',json(plan),'execution',a.execution,'ownership',a.ownership)
                FROM reservations h LEFT JOIN attempts a ON a.dispatch=h.dispatch WHERE h.task=? ORDER BY h.rowid", task)?,
            Query::Usage { task } => rows(db, "SELECT json_object('dispatch',dispatch,'task',task,'attempt',attempt,'stage',stage,
                'provider',json_extract(plan,'$.provider'),'agent',json_extract(plan,'$.agent'),'runtime',json_extract(plan,'$.runtime'),
                'pool',pool,'usage',json(body)) FROM usage_records JOIN reservations USING(dispatch)
                JOIN attempts USING(dispatch,task,instance) WHERE task=? ORDER BY usage_records.rowid", task)?,
        };
        Ok(json!({ "schema": 1, "data": data }))
    }
}

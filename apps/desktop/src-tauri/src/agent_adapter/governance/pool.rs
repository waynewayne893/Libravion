use super::*;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub enum Quota { Available, Limited, Exhausted, Unknown }

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub enum Source { Manual, VerifiedProvider, LocalStatistics, Synthetic }

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub enum Grade { Observed, Estimated, Unknown }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Sample {
    pub schema: u8,
    pub window: String,
    pub status: Quota,
    pub remaining: Option<u32>,
    pub limit: Option<u32>,
    pub reset: Option<i64>,
    pub observed: i64,
    pub valid_until: i64,
    pub source: Source,
    pub grade: Grade,
    pub evidence: String,
}

#[derive(Serialize, Deserialize)]
pub struct Limits {
    pub capacity: u32,
    pub concurrency: u32,
    pub state: Availability,
    pub windows: BTreeSet<String>,
}

#[derive(Serialize)]
pub struct Pool {
    pub id: PoolId,
    pub revision: i64,
    pub limits: Limits,
    pub reserved: i64,
    pub free: i64,
    pub concurrent: i64,
    pub samples: BTreeMap<String, (i64, Sample)>,
    pub remaining: Option<i64>,
    pub valid_until: Option<i64>,
    pub blockers: Vec<String>,
}

pub fn configure(db: &Connection, registry: &AgentRegistry, pool: &PoolId, expected: i64, limits: &Limits) -> Result<()> {
    ensure(registry.pool(pool).is_some() && limits.capacity > 0 && limits.concurrency > 0 &&
        !limits.windows.is_empty() && limits.windows.iter().all(|s| label(s)), "invalid pool limits")?;
    let args = params![pool.as_str(), limits.capacity, limits.concurrency, encode(&limits.state)?, encode(&limits.windows)?];
    let n = if expected == 0 {
        db.execute("INSERT INTO pool_limits(pool,capacity,concurrency,state,windows) VALUES(?,?,?,?,?)", args)?
    } else {
        db.execute("UPDATE pool_limits SET capacity=?2,concurrency=?3,state=?4,windows=?5,revision=revision+1
             WHERE pool=?1 AND revision=?6", params![pool.as_str(), limits.capacity, limits.concurrency, encode(&limits.state)?, encode(&limits.windows)?, expected])?
    };
    ensure(n == 1, "stale pool revision")
}

pub fn observe_quota(db: &Connection, pool: &PoolId, sample: &Sample) -> Result<i64> {
    let s = sample;
    ensure(s.schema == 1 && label(&s.window) && label(&s.evidence) && s.observed >= 0 && s.observed <= clock(db)?
            && s.valid_until>s.observed && s.reset.is_none_or(|r| r>s.observed)
            && s.remaining.zip(s.limit).is_none_or(|(a, b)| a <= b)
            && (s.status != Quota::Exhausted || s.remaining.is_none_or(|v| v == 0)), "invalid observation")?;
    Ok(db.query_row("INSERT INTO quota_samples(pool,window,observed,body)
        SELECT ?1,?2,?3,?4 WHERE EXISTS (SELECT 1 FROM pool_limits,json_each(windows) WHERE pool=?1 AND value=?2)
        AND NOT EXISTS(SELECT 1 FROM quota_samples WHERE pool=?1 AND window=?2 AND observed>=?3)
        RETURNING id", params![pool.as_str(), s.window, s.observed, encode(s)?], |r| r.get(0))?)
}

// A reset is an expiry boundary, never proof of replenishment. Require fresh
// evidence after settlement so spent units cannot be repeatedly allocated.
pub(super) fn snapshot(db: &Connection, id: &PoolId, now: i64, exclude: Option<&str>, runtime: Option<&RuntimeEntity>) -> Result<Option<Pool>> {
    let Some((capacity, concurrency, state, windows, revision)) = db.query_row(
        "SELECT capacity,concurrency,state,windows,revision FROM pool_limits WHERE pool=?", [id.as_str()],
        |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get(4)?))).optional()? else { return Ok(None) };
    let limits = Limits { capacity, concurrency, state: serde_json::from_str(&state)?, windows: serde_json::from_str(&windows)? };
    let (reserved, concurrent, settled, settled_seq): (i64, i64, Option<i64>, Option<i64>) = db.query_row(
        "SELECT coalesce(sum(units) FILTER(WHERE state IN ('reserved','bound')),0),
         count(*) FILTER(WHERE state IN ('reserved','bound')),max(changed) FILTER(WHERE state='settled'),
         max(after_sample) FILTER(WHERE state='settled')
         FROM reservations WHERE pool=? AND dispatch IS NOT ?", params![id.as_str(), exclude], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
    let invalidated: Option<i64> = db.query_row(
        "SELECT max(invalidated) FROM quota_invalidations WHERE scope='workspace'
         OR (scope='pool' AND subject=?1) OR (scope='account' AND subject=?2)
         OR (scope='runtime' AND subject=?3)",
        params![id.as_str(),runtime.map(|r|r.account_id.as_str()),runtime.map(|r|r.id.as_str())], |r|r.get(0))?;
    let invalidated_seq: Option<i64> = db.query_row(
        "SELECT max(after_sample) FROM quota_invalidations WHERE scope='workspace'
         OR (scope='pool' AND subject=?1) OR (scope='account' AND subject=?2)
         OR (scope='runtime' AND subject=?3)",
        params![id.as_str(),runtime.map(|r|r.account_id.as_str()),runtime.map(|r|r.id.as_str())], |r|r.get(0))?;
    let sequence_floor = invalidated_seq.unwrap_or(0).max(settled_seq.unwrap_or(0));
    let mut blockers = vec![];
    let mut samples = BTreeMap::new();
    let mut remaining = None;
    let mut until = None;
    let mut unknown = false;
    for w in &limits.windows {
        let Some((key, body, fresh)) = db.query_row(
            "SELECT id,body,observed>coalesce(?3,-1) AND id>coalesce(?4,0) AND observed=json_extract(body,'$.observed')
             FROM quota_samples WHERE pool=?1 AND window=?2 ORDER BY id DESC LIMIT 1",
            params![id.as_str(), w, settled.max(invalidated), sequence_floor],
            |r| Ok((r.get(0)?, r.get::<_, String>(1)?, r.get::<_,bool>(2)?))).optional()? else {
            blockers.push(format!("quota_missing/{w}"));
            unknown = true;
            continue
        };
        let s: Sample = serde_json::from_str(&body)?;
        let end = s.valid_until.min(s.reset.unwrap_or(s.valid_until));
        if s.observed > now || end <= now || !fresh {
            blockers.push(format!("quota_stale/{w}"));
            unknown = true;
        } else if s.grade != Grade::Observed || s.status == Quota::Unknown {
            blockers.push(format!("quota_unknown/{w}"));
            unknown = true;
        } else if s.status == Quota::Exhausted || s.remaining == Some(0) {
            blockers.push(format!("quota_exhausted/{w}"));
            remaining = Some(0);
        } else if let Some(n) = s.remaining {
            let left = (i64::from(n) - reserved).max(0);
            remaining = Some(remaining.unwrap_or(left).min(left));
        } else {
            blockers.push(format!("remaining_unknown/{w}"));
            unknown = true;
        }
        until = Some(until.unwrap_or(end).min(end));
        samples.insert(w.clone(), (key, s));
    }
    if concurrent >= i64::from(concurrency) { blockers.push("concurrency".into()); }
    Ok(Some(Pool { id: id.clone(), revision, limits, reserved, free: (i64::from(capacity) - reserved).max(0),
                concurrent, samples, remaining: if unknown { None } else { remaining }, valid_until: until, blockers }))
}

/// Only a reviewed, exact historical linkage may narrow the workspace fallback.
/// The registry alone cannot prove where a legacy execution consumed quota.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LegacyLink {
    pub dispatch: String,
    pub instance: String,
    pub epoch: i64,
    pub fingerprint: String,
    pub runtime: RuntimeId,
    pub account: AccountId,
    pub pool: PoolId,
    pub witness: String,
}

fn verified_link(db: &Connection, link: &LegacyLink) -> Result<()> {
    let bytes = m4::checkpoint::bytes(db,&link.witness)?;
    let receipt: Value = serde_json::from_slice(&bytes)?;
    ensure(receipt==json!({"schema":1,"dispatch":link.dispatch,"instance":link.instance,
        "epoch":link.epoch,"fingerprint":link.fingerprint,"runtime":link.runtime,
        "account":link.account,"pool":link.pool,"origin":"offline","verified":true}),
        "historical receipt mismatch")
}

pub fn link_legacy(db: &mut Connection, registry: &AgentRegistry, link: &LegacyLink) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let i = ledger::intent_for_dispatch(&tx,&link.dispatch)?;
    verified_link(&tx,link)?;
    let r = registry.runtime(&link.runtime).ok_or("missing runtime")?;
    registry.verify_pool(r,&link.pool)?;
    ensure(i.agent == r.agent_id.as_str() && i.runtime == r.id.as_str() && r.account_id == link.account
        && i.instance == link.instance && digest(&i)? == link.fingerprint && label(&link.witness),
        "unverified historical identity")?;
    ensure(!tx.query_row("SELECT EXISTS(SELECT 1 FROM release_decisions WHERE dispatch=?)",
        [&link.dispatch], |r|r.get::<_,bool>(0))?, "historical mapping already reviewed")?;
    let evidence = m4::checkpoint::deposit(&tx,encode(link)?.as_bytes())?;
    ensure(tx.execute("INSERT INTO legacy_pool_links(dispatch,fingerprint,pool,evidence)
        SELECT dispatch,fingerprint,?,? FROM attempts a WHERE dispatch=? AND instance=? AND epoch=?
        AND ownership!='RELEASED' AND NOT EXISTS(SELECT 1 FROM reservations h WHERE h.dispatch=a.dispatch)",
        params![link.pool.as_str(),evidence,link.dispatch,link.instance,link.epoch])? == 1,"not legacy")?;
    tx.commit()?;
    Ok(())
}

fn legacy_pool(db: &Connection, dispatch: &str) -> Result<Option<String>> {
    let row: Option<(String,String)> = db.query_row("SELECT l.pool,l.evidence FROM legacy_pool_links l
        JOIN attempts a USING(dispatch,fingerprint) WHERE dispatch=?", [dispatch],
        |r|Ok((r.get(0)?,r.get(1)?))).optional()?;
    let Some((pool,evidence)) = row else {return Ok(None)};
    let link: LegacyLink = serde_json::from_slice(&m4::checkpoint::bytes(db,&evidence)?)?;
    let i = ledger::intent_for_dispatch(db,dispatch)?;
    verified_link(db,&link)?;
    ensure(link.dispatch==dispatch && link.fingerprint==digest(&i)? && link.pool.as_str()==pool
        && link.instance==i.instance && link.epoch==i.expected_epoch+1 && link.runtime.as_str()==i.runtime,
        "legacy evidence mismatch")?;
    Ok(Some(pool))
}

// Resolve the subject from the durable assignment, never from event-supplied IDs.
pub(crate) fn invalidate(db: &Connection, dispatch: &str, scope: m4::LimitScope, reason: &str) -> Result<()> {
    use m4::LimitScope::*;
    let i = ledger::intent_for_dispatch(db,dispatch)?;
    let assigned: Option<(String,String)> = db.query_row(
        "SELECT h.pool,json_extract(h.plan,'$.account') FROM reservations h JOIN attempts a
         USING(dispatch,instance,task,fingerprint) WHERE dispatch=? AND h.state IN ('bound','settled')
         AND json_extract(h.plan,'$.runtime')=json_extract(a.intent,'$.runtime')
         AND json_extract(h.plan,'$.pool.id')=h.pool", [dispatch], |r| Ok((r.get(0)?,r.get(1)?))).optional()?;
    let (kind,subject) = match (scope,assigned) {
        (Runtime,_) => ("runtime",Some(i.runtime)),
        (Account,Some((_,id))) => ("account",Some(id)),
        (Pool,Some((pool,_))) => ("pool",Some(pool)),
        (Pool,None) => match legacy_pool(db,dispatch)? {
            Some(pool) => ("pool",Some(pool)),
            None => ("workspace",None),
        },
        _ => ("workspace",None),
    };
    db.execute("INSERT INTO quota_invalidations(dispatch,reason,scope,subject,after_sample) VALUES(?,?,?,?,(SELECT coalesce(max(id),0) FROM quota_samples))",
        params![dispatch,reason,kind,subject])?;
    Ok(())
}

pub(crate) fn settle(db: &Connection, b: &m4::Binding, decision: &str) -> Result<()> {
    let updated = db.execute("UPDATE reservations SET state='settled',reason=?,changed=unixepoch(),
        after_sample=(SELECT coalesce(max(id),0) FROM quota_samples)
        WHERE dispatch=? AND instance=? AND state='bound' AND EXISTS(
        SELECT 1 FROM attempts a WHERE a.dispatch=reservations.dispatch AND a.task=reservations.task
        AND a.fingerprint=reservations.fingerprint AND a.epoch=? AND a.ownership='RELEASED')",
        params![decision,b.dispatch,b.instance,b.epoch])?;
    if updated == 0 {
        ensure(!db.query_row("SELECT EXISTS(SELECT 1 FROM reservations WHERE dispatch=? OR instance=?)",
            params![b.dispatch,b.instance], |r|r.get::<_,bool>(0))?, "inconsistent reservation")?;
        invalidate(db,&b.dispatch,m4::LimitScope::Pool,"legacy_release")?;
    }
    Ok(())
}

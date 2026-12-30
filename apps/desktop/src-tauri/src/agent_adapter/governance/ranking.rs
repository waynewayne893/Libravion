use super::*;
use std::cmp::Reverse;

#[derive(Serialize)]
pub struct Factors {
    pub preferred: Option<usize>,
    pub role: Option<usize>,
    pub capacity_margin: u8,
    pub extras: usize,
    pub verified_deliveries: Vec<String>,
    pub headroom: Option<i64>,
    pub micros: Option<Estimate>,
    pub seconds: Option<Estimate>,
}

fn estimate_key(e: &Option<Estimate>) -> (u8, Option<u32>) {
    match e {
        Some(x) if label(&x.evidence) && x.grade == Grade::Observed => (0, Some(x.value)),
        Some(x) if label(&x.evidence) && x.grade == Grade::Estimated => (1, Some(x.value)),
        _ => (2, None)
    }
}

#[derive(Serialize)]
pub struct Candidate {
    pub runtime: RuntimeId,
    pub agent: String,
    pub provider: Option<ProviderId>,
    pub model: Option<ModelId>,
    pub account: AccountId,
    pub fault_domain: Option<String>,
    pub pool: Option<Pool>,
    pub evidence: String,
    pub valid_until: i64,
    pub offer_digest: String,
    pub factors: Factors,
    pub blockers: Vec<String>,
    pub pending: Vec<&'static str>,
}

impl Candidate {
    fn key(&self) -> impl Ord + '_ {
        let f = &self.factors;
        (f.preferred.unwrap_or(usize::MAX), f.role.unwrap_or(usize::MAX),
            Reverse(f.extras), Reverse(f.verified_deliveries.len()), f.capacity_margin,
            Reverse(f.headroom), estimate_key(&f.micros), estimate_key(&f.seconds), &self.runtime)
    }
}

#[derive(Serialize)]
pub struct AssignmentIntent {
    pub task: i64,
    pub stage: String,
    pub attempt: i64,
    pub dispatch: String,
    pub runtime: RuntimeId,
    pub pool: String,
    pub units: u32,
    pub fingerprint: String,
}

#[derive(Serialize)]
pub struct Handover {
    pub execution: String,
    pub previous_runtime: String,
    // These are identifiers of rejected candidates, never an executable ranking.
    pub blocked_alternatives: Vec<RuntimeId>,
    pub requires: [&'static str; 5],
}

#[derive(Serialize)]
pub struct Decision {
    pub schema: u8,
    pub policy_version: Option<i64>,
    pub blocked: bool,
    pub blockers: Vec<String>,
    pub recommended: Option<Candidate>,
    pub alternatives: Vec<Candidate>,
    pub rejected: Vec<Candidate>,
    pub intent: Option<AssignmentIntent>,
    pub review: Option<ReviewPlan>,
    pub handover: Option<Handover>,
    pub automatic_dispatch: bool,
}

fn history(db: &Connection, r: &RuntimeEntity, task: &m4::Task) -> Result<Vec<String>> {
    let mut q = db.prepare("SELECT a.task,a.dispatch FROM attempts a JOIN tasks t ON t.id=a.task AND t.epoch=a.epoch
        JOIN reservations h ON h.dispatch=a.dispatch WHERE a.acceptance='accepted' AND a.execution='SUCCEEDED'
        AND json_extract(h.plan,'$.runtime')=? AND json_extract(h.plan,'$.account')=?
        AND json_extract(h.plan,'$.provider')=? AND json_extract(h.plan,'$.agent')=?
        AND json_extract(t.spec,'$.capability')=? ORDER BY a.dispatch")?;
    let mut verified = vec![];
    for row in q.query_map(params![r.id.as_str(), r.account_id.as_str(), r.provider_id.as_str(), r.agent_id.as_str(), task.capability],
        |row| Ok((row.get(0)?, row.get(1)?)))? {
        let (task_id, d) = row?;
        if m4::checkpoint::complete(db, task_id).is_ok() { verified.push(d) }
    }
    Ok(verified)
}

struct Round<'a> {
    db: &'a Connection, planner: &'a Planner, task: i64, spec: &'a m4::Task, job: &'a Job,
    policy: &'a Policy, now: i64, exclude: Option<&'a str>,
}

impl Round<'_> {
    fn assess(&self, id: &RuntimeId, o: &Offer) -> Result<Candidate> {
        let db = self.db;
        let hub = &self.planner.hub;
        let registry = hub.registry();
        let d = &self.job.demand;
        let i = &o.intent;
        let t = self.spec;
        let p = self.policy;
        let r = registry.runtime(id);
        let mut b = vec![];
        let mut pending = vec![];
        let mut pool = None;
        let mut verified = vec![];
        let mut role = None;
        if !label(&o.evidence) || o.valid_until <= self.now { b.push("runtime_evidence_stale".into()); }
        if !label(&d.data_scope) || !o.data_scopes.contains(&d.data_scope) { b.push("data_scope".into()); }
        if review(t, d).independent && !t.risk_review { b.push("independent_review_not_in_contract".into()); }
        if d.units == 0 { b.push("invalid_units".into()); }
        if !d.additional.iter().all(|c| o.resource.capabilities.contains(c)) { b.push("missing_capability".into()); }
        if p.forbidden.contains(id) { b.push("forbidden".into()); }
        if p.min_complexity.get(id).is_some_and(|n| t.complexity < *n) { b.push("reserved_for_complex".into()); }
        if i.task != self.task || i.runtime != id.as_str() { b.push("intent_mismatch".into()); }
        let cost = estimate_key(&o.micros).1;
        let seconds = estimate_key(&o.seconds).1;
        if cost.is_none() { pending.push("cost_unknown"); }
        if seconds.is_none() { pending.push("duration_unknown"); }
        if [d.max_micros, p.max_micros].into_iter().flatten().any(|max| cost.is_none_or(|n| n > max)) { b.push("cost_limit".into()); }
        if d.deadline.is_some_and(|end| seconds.is_none_or(|s| self.now + i64::from(s) > end)) { b.push("deadline".into()); }

        if let Some(r) = r {
            if i.agent != r.agent_id.as_str() || o.account != r.account_id ||
            o.model.as_ref().is_some_and(|m| registry.model(m).is_none_or(|x| x.agent_id != r.agent_id || x.provider_id != r.provider_id)) ||
            i.session.as_ref().is_some_and(|s| SessionId::new(s).ok().and_then(|k| registry.session(&k))
                    .is_none_or(|x| x.runtime_id != *id || x.model_id != o.model)) {
                b.push("identity_mismatch".into());
            }
            if parameters(d, r, &o.model, &o.args_digest).ok().as_ref() != Some(&i.params_digest) { b.push("permit_scope".into()); }
            if p.agent.as_ref().is_some_and(|a| a != &r.agent_id) { b.push("agent_pin".into()); }
            role = p.prefer_by_capability.get(&t.capability).and_then(|list| list.iter().position(|a| a == &r.agent_id));
            if r.location != d.location { b.push("location".into()); }
            let identity = AdapterIdentity::new(r.provider_id.clone(), r.agent_id.clone(), r.adapter_id.clone(), r.adapter_version.clone())?;
            if !hub.admits_projection(&identity) { b.push("host_not_admitted".into()); }
            match hub.descriptor(&identity) {
                Err(_) => b.push("descriptor_missing".into()),
                Ok(desc) => {
                    if !desc.gate(AdapterOperation::Start).is_ok_and(|cap| {
                        matches!(cap.evidence, Evidence::StaticVerified | Evidence::RuntimeVerified)
                    }) {
                        b.push("start_unverified".into());
                    }
                    match from_m4_resource(registry, &desc, id, &o.resource, t, &d.profile) {
                        Ok(input) => b.extend(evaluate(registry, &input).blockers.into_iter().map(|x| format!("{x:?}"))),
                        Err(_) => b.push("resource_binding".into())
                    }
                }
            }
            if let Some(k) = &r.resource_pool {
                pool = pool::snapshot(db, k, self.now, self.exclude, Some(r))?;
            }
            verified = history(db, r, t)?;
        } else { b.push("runtime_missing".into()); }
        let mut headroom = None;
        if let Some(pool) = &pool {
            b.extend(pool.blockers.iter().cloned());
            if pool.limits.state != Availability::Available { b.push("pool_unavailable".into()); }
            let units = i64::from(d.units);
            if pool.free < units { b.push("capacity".into()); }
            if pool.remaining.is_some_and(|n| n < units) { b.push("quota_insufficient".into()); }
            let floor = i64::from(*p.reserve.get(&pool.id).unwrap_or(&0));
            headroom = pool.remaining.map(|n| n.min(pool.free) - units - floor);
            if floor > 0 && headroom.is_some_and(|n| n < 0) { b.push("reserve_floor".into()); }
        } else { b.push("pool_missing".into()); }
        if let Err(e) = ledger::preflight(db, i, &o.resource, &self.job.observed) { b.push(format!("core/{e}")); }
        if pool.as_ref().is_some_and(|p| p.samples.values().any(|(_, s)| s.source == Source::Synthetic)) { pending.push("synthetic_only"); }
        if verified.is_empty() { pending.push("delivery_unverified"); }
        Ok(Candidate { runtime: id.clone(), agent: i.agent.clone(), account: o.account.clone(), model: o.model.clone(),
                fault_domain: registry.account(&o.account).map(|x| x.fault_domain_group.clone()), provider: r.map(|x| x.provider_id.clone()),
                offer_digest: digest(o)?, evidence: o.evidence.clone(), valid_until: o.valid_until, pool, blockers: b, pending,
                factors: Factors { preferred: p.preferred.iter().position(|x| x == id), role, capacity_margin: o.resource.capacity.saturating_sub(t.complexity),
                    extras: d.desirable.iter().filter(|s| o.resource.capabilities.contains(s)).count(),
                    verified_deliveries: verified, headroom, micros: o.micros.clone().filter(|_| cost.is_some()), seconds: o.seconds.clone().filter(|_| seconds.is_some()) } })
    }
}

impl Planner {
    pub fn evaluate(&self, db: &mut Connection, task: i64) -> Result<Decision> {
        let tx = db.transaction()?;
        self.decide(&tx, task, None)
    }
    pub(super) fn decide(&self, db: &Connection, task: i64, exclude: Option<&str>) -> Result<Decision> {
        let spec = m4::spec(db, task)?;
        let mut out = Decision { schema: 1, policy_version: None, blocked: true, blockers: vec![], recommended: None,
            alternatives: vec![], rejected: vec![], intent: None, handover: None, review: None, automatic_dispatch: false };
        let Some((version, p)) = policy(db)? else {
            out.blockers.push("policy_missing".into());
            return Ok(out)
        };
        out.policy_version = Some(version);
        let Some(job) = self.jobs.get(&task) else {
            out.blockers.push("host_inputs_missing".into());
            return Ok(out)
        };
        out.review = Some(review(&spec, &job.demand));
        let now = clock(db)?;
        let round = Round { db, planner: self, task, spec: &spec, job, policy: &p, now, exclude };
        let held: Option<(String, String)> = db.query_row(
            "SELECT execution,json_extract(intent,'$.runtime') FROM attempts WHERE task=? AND ownership!='RELEASED'",
            [task], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
        if let Some((execution, previous_runtime)) = held {
            out.blockers.push(format!("ownership/{execution}"));
            let blocked_alternatives = job.offers.keys().filter(|id| id.as_str() != previous_runtime).cloned().collect();
            out.handover = Some(Handover { execution, previous_runtime, blocked_alternatives,
                    requires: ["positive_reconciliation", "stop_proof", "verified_checkpoint", "new_permit", "core_ownership_change"] });
        }
        let stages: BTreeSet<_> = job.offers.values().map(|o| (&o.intent.stage, o.intent.attempt, o.intent.expected_epoch)).collect();
        if stages.len() > 1 { out.blockers.push("mixed_attempts".into()); }
        if db.query_row("SELECT EXISTS(SELECT 1 FROM reservations WHERE task=? AND state IN ('bound','reserved') AND dispatch IS NOT ?)",
            params![task, exclude], |r| r.get(0))? { out.blockers.push("reservation_held".into()); }
        if db.query_row("SELECT EXISTS(SELECT 1 FROM attempts a WHERE ownership!='RELEASED' AND NOT EXISTS
        (SELECT 1 FROM reservations h WHERE h.dispatch=a.dispatch AND h.state='bound'))", [], |r| r.get(0))? {
            out.blockers.push("legacy_occupancy_unknown".into());
        }
        let mut eligible = vec![];
        for (id, o) in &job.offers {
            let mut c = round.assess(id, o)?;
            c.blockers.extend(out.blockers.iter().cloned());
            if db.query_row("SELECT EXISTS(SELECT 1 FROM reservations WHERE (dispatch=? OR instance=?) AND dispatch IS NOT ?)",
                params![o.intent.dispatch, o.intent.instance, exclude], |r| r.get(0))? { c.blockers.push("duplicate_reservation".into()); }
            if c.blockers.is_empty() { eligible.push(c) } else { out.rejected.push(c) }
        }
        eligible.sort_by(|a, b| a.key().cmp(&b.key()));
        let mut iter = eligible.into_iter();
        if let Some(c) = iter.next() {
            let i = &job.offers[&c.runtime].intent;
            out.intent = Some(AssignmentIntent { task, stage: i.stage.clone(), attempt: i.attempt, dispatch: i.dispatch.clone(),
                    runtime: c.runtime.clone(), pool: c.pool.as_ref().ok_or("pool")?.id.to_string(), units: job.demand.units, fingerprint: digest(i)? });
            out.recommended = Some(c);
            out.alternatives = iter.collect();
            out.blocked = false;
        } else { out.blockers.push("no_eligible_candidate".into()); }
        Ok(out)
    }
}

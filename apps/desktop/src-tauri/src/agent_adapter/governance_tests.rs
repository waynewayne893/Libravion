use super::*;
use super::governance::*;
use std::collections::BTreeSet;

fn now(db: &Connection) -> i64 {
    db.query_row("SELECT unixepoch()", [], |r| r.get(0)).unwrap()
}

fn sample(db: &Connection, window: &str) -> Sample {
    let ts = now(db);
    Sample {
        schema: 1, window: window.into(), status: Quota::Available,
        remaining: Some(8), limit: Some(8), observed: ts - 50,
        valid_until: ts + 600, reset: Some(ts + 1200),
        source: Source::Synthetic, evidence: "fixture".into(), grade: Grade::Observed,
    }
}

fn limits(capacity: u32) -> Limits {
    Limits {
        capacity, concurrency: 2, state: Availability::Available,
        windows: ["day".into(), "week".into()].into(),
    }
}

fn fixture(db: &mut Connection) -> Result<Planner> {
    let mut registry = AgentRegistry::new();
    let mut families = vec![];
    for (name, pool) in [("a","shared"), ("b","shared"), ("c","solo"), ("dsh","solo"), ("liar","solo")] {
        families.push(register_family(&mut registry,"vendor",name,"1",name,name,name,pool));
    }
    let mut hub = AdapterHub::new(registry);
    for f in &families {
        let desc = CapabilityDescriptor::new(f.identity.clone()).with(AdapterOperation::Start, allowed());
        match f.runtime.as_str() {
            "dsh" => hub.register_adapter(Box::new(DshNotAdmitted::new(f.identity.clone())))?,
            "liar" => hub.register_adapter(Box::new(CountingAdapter::new(f.identity.clone(),desc)))?,
            _ => hub.register_projection(desc)?,
        }
    }
    for id in ["shared","solo"] {
        let pool = poolid(id);
        configure(db,hub.registry(),&pool,0,&limits(4))?;
        for w in ["day","week"] {
            observe_quota(db,&pool,&sample(db,w))?;
        }
    }
    install(db,1,&Policy::default())?;
    let mut jobs = BTreeMap::new();
    add_task(db,"second")?;
    add_task(db,"third")?;
    for task in 1..=3 {
        let demand = Demand {
            authority: Authority::R2, risk: Risk::StateConcurrency, profile: "offline".into(),
            location: ExecutionLocation::Local, data_scope: "repo".into(),
            additional: BTreeSet::new(), desirable: BTreeSet::new(), independent: false,
            after_fix: false, units: 2, deadline: None, max_micros: None,
        };
        let mut offers = BTreeMap::new();
        for f in &families {
            let id = format!("{}-{task}",f.runtime);
            let mut i = intent(db,task,f,&id,&format!("instance-{id}"))?;
            let rt = hub.registry().runtime(&f.runtime).unwrap();
            i.params_digest = parameters(&demand,rt,&None,&"a".repeat(64))?;
            ledger::register(db,&i,"human",now(db)+3600)?;
            offers.insert(f.runtime.clone(),Offer {
                resource: resource(&i.agent,f.pool.as_str()), intent: i, account: f.account.clone(),
                data_scopes: ["repo".into()].into(), model: None, valid_until: now(db)+600,
                evidence: "fixture".into(), args_digest: "a".repeat(64), micros: None, seconds: None,
            });
        }
        jobs.insert(task,Job {demand, observed: baseline(), offers});
    }
    Ok(Planner {hub,jobs})
}

fn offer<'a>(p: &'a mut Planner, id: &str) -> &'a mut Offer {
    p.jobs.get_mut(&1).unwrap().offers.get_mut(&rtid(id)).unwrap()
}

fn blocked(d: &Decision,id: &str,reason: &str) {
    let c = d.rejected.iter().find(|c|c.runtime==rtid(id)).expect("rejected candidate");
    assert!(c.blockers.iter().any(|x|x.contains(reason)), "{id} {:?}",c.blockers);
}

#[test]
fn stable_ranking_host_and_user_constraints() -> Result<()> {
    let mut db = setup_db()?;
    let p = fixture(&mut db)?;
    let policy = Policy {
        preferred: vec![rtid("liar"),rtid("dsh"),rtid("b")],
        min_complexity: [(rtid("a"),3)].into(),..Default::default()
    };
    install(&db,2,&policy)?;
    assert!(install(&db,2,&policy).is_err());
    let d = p.evaluate(&mut db,1)?;
    assert_eq!(serde_json::to_value(&d)?,p.query(&mut db,Query::Evaluate{task:1})?["data"]);
    println!("OFFLINE_DECISION={}",serde_json::to_string(&d)?);
    assert_eq!(d.intent.as_ref().unwrap().runtime,rtid("b"));
    assert_eq!(d.alternatives[0].runtime,rtid("c"));
    blocked(&d,"a","reserved_for_complex");
    blocked(&d,"liar","host_not_admitted");
    blocked(&d,"dsh","start_unverified");
    assert!(!d.automatic_dispatch);
    install(&db,3,&Policy{agent:Some(agid("dsh")),..Default::default()})?;
    assert!(p.evaluate(&mut db,1)?.blocked);
    assert!(p.reserve(&mut db,&d).is_err());
    Ok(())
}

#[test]
fn identity_scope_capability_revocation_and_budget_fail_closed() -> Result<()> {
    let mut db = setup_db()?;
    let mut p = fixture(&mut db)?;
    offer(&mut p,"a").account = acid("b");
    offer(&mut p,"b").resource.pool = Some("solo".into());
    offer(&mut p,"c").resource.capabilities.clear();
    let d = p.evaluate(&mut db,1)?;
    assert!(d.blocked && d.intent.is_none());
    blocked(&d,"a","identity_mismatch");
    blocked(&d,"b","resource_binding");
    blocked(&d,"c","CapabilityIneligible");
    offer(&mut p,"a").account = acid("a");
    ledger::revoke(&db,"permit-a-1")?;
    blocked(&p.evaluate(&mut db,1)?,"a","authorization");
    offer(&mut p,"b").data_scopes.clear();
    install(&db,2,&Policy{max_micros:Some(1),..Default::default()})?;
    let d = p.evaluate(&mut db,1)?;
    blocked(&d,"b","data_scope");
    blocked(&d,"c","cost_limit");
    p.jobs.get_mut(&1).unwrap().demand.authority = Authority::R3;
    blocked(&p.evaluate(&mut db,1)?,"c","permit_scope");
    Ok(())
}

#[test]
fn stale_estimated_unknown_and_reset_never_refill() -> Result<()> {
    let mut db = setup_db()?;
    let p = fixture(&mut db)?;
    let mut s = sample(&db,"week");
    let pool = poolid("shared");
    for (n,reason) in ["unknown","unknown","exhausted","stale","remaining_unknown"].iter().enumerate() {
        s.observed += 1;
        match n {
            0 => s.status = Quota::Unknown,
            1 => {s.status = Quota::Limited; s.grade = Grade::Estimated;},
            2 => {s.status = Quota::Exhausted; s.grade = Grade::Observed; s.remaining = Some(0);},
            3 => s.reset = Some(now(&db)-1),
            _ => {s.reset = None; s.status = Quota::Available; s.remaining = None;},
        }
        observe_quota(&db,&pool,&s)?;
        assert!(observe_quota(&db,&pool,&s).is_err());
        let d = p.evaluate(&mut db,1)?;
        blocked(&d,"a",reason);
        blocked(&d,"b",reason);
        assert_eq!(d.intent.unwrap().runtime,rtid("c"));
    }
    let pools = p.query(&mut db,Query::Pools{})?;
    assert!(pools["data"][0]["remaining"].is_null());
    assert_eq!(p.query(&mut db,Query::Quota{pool})?["data"].as_array().unwrap().len(),7);
    Ok(())
}

#[test]
fn reservation_is_not_ownership_and_cancellation_is_explicit() -> Result<()> {
    let mut db = setup_db()?;
    let p = fixture(&mut db)?;
    let first = p.evaluate(&mut db,1)?;
    let a = first.intent.as_ref().unwrap();
    p.reserve(&mut db,&first)?;
    assert!(p.reserve(&mut db,&first).is_err());
    assert!(ledger::lookup(&db,&a.dispatch).is_err());
    let second = p.evaluate(&mut db,2)?;
    assert_eq!(second.intent.unwrap().runtime,rtid("c"));
    assert_eq!(second.alternatives[0].pool.as_ref().unwrap().reserved,2);
    assert_eq!(second.alternatives[1].pool.as_ref().unwrap().reserved,2);
    let o = &p.jobs[&1].offers[&rtid("a")];
    assert!(ledger::claim(&mut db,&o.intent,&o.resource,&baseline()).is_err());
    assert!(cancel_unstarted(&mut db,&a.dispatch,"wrong","abort").is_err());
    cancel_unstarted(&mut db,&a.dispatch,&a.fingerprint,"abort")?;
    assert!(p.claim_reserved(&mut db,1,&a.runtime).is_err());
    assert_eq!(p.query(&mut db,Query::Pools{})?["data"][0]["reserved"],0);
    Ok(())
}

fn path() -> std::path::PathBuf {
    std::env::temp_dir().join(format!("m5-{}-{}.db",std::process::id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()))
}

#[test]
fn two_connections_cannot_overbook_shared_pool() -> Result<()> {
    let mut db = setup_db()?;
    let p = fixture(&mut db)?;
    configure(&db,p.hub.registry(),&poolid("shared"),1,&limits(2))?;
    install(&db,2,&Policy{forbidden:[rtid("c")].into(),..Default::default()})?;
    let file = path();
    db.execute("VACUUM INTO ?",[file.to_str().unwrap()])?;
    let barrier = std::sync::Barrier::new(2);
    let race = |task| -> Result<bool> {
        let mut db = Connection::open(&file)?;
        let d = p.evaluate(&mut db,task)?;
        assert!(!d.blocked);
        barrier.wait();
        Ok(p.reserve(&mut db,&d).is_ok())
    };
    std::thread::scope(|scope| -> Result<()> {
        let other = scope.spawn(||race(2));
        assert_ne!(race(1)?,other.join().unwrap()?);
        Ok(())
    })?;
    let mut db = Store::open(&file)?.0;
    assert_eq!(p.query(&mut db,Query::Pools{})?["data"][0]["reserved"],2);
    blocked(&p.evaluate(&mut db,3)?,"b","capacity");
    Ok(())
}

#[test]
fn claim_fault_then_unknown_restart_and_controlled_settlement() -> Result<()> {
    use continuity::{checkpoint,Observation,Outcome,StopProof,Work};
    let mut db = setup_db()?;
    let p = fixture(&mut db)?;
    let first = p.evaluate(&mut db,1)?;
    let a = first.intent.as_ref().unwrap();
    p.reserve(&mut db,&first)?;
    db.execute_batch("CREATE TEMP TRIGGER fault BEFORE INSERT ON attempts BEGIN SELECT RAISE(ABORT,'injected'); END;")?;
    assert!(p.claim_reserved(&mut db,1,&a.runtime).err().unwrap().to_string().contains("injected"));
    assert_eq!(p.query(&mut db,Query::Reservations{task:1})?["data"][0]["state"],"reserved");
    db.execute_batch("DROP TRIGGER fault")?;
    let mut b = p.claim_reserved(&mut db,1,&a.runtime)?;
    ledger::observe(&mut db,&b,"start",Observation::Started)?;
    b.seq += 1;
    ledger::observe(&mut db,&b,"quota",Observation::Exhausted)?;
    let file = path();
    db.execute("VACUUM INTO ?",[file.to_str().unwrap()])?;
    drop(db);
    let mut db = Store::open(&file)?.0;
    let state = ledger::lookup(&db,&a.dispatch)?;
    assert_eq!(state["execution"],"UNKNOWN");
    b.seq = state["seq"].as_i64().unwrap();
    assert!(cancel_unstarted(&mut db,&a.dispatch,&a.fingerprint,"timeout").is_err());
    let d = p.evaluate(&mut db,1)?;
    assert!(d.blocked && d.intent.is_none() && d.alternatives.is_empty());
    blocked(&d,"c","ownership/UNKNOWN");
    let handover = d.handover.unwrap();
    assert!(handover.blocked_alternatives.contains(&rtid("c")));
    assert_eq!(handover.previous_runtime,"a");
    assert_eq!(ledger::lookup(&db,&a.dispatch)?,state);
    assert_eq!(p.query(&mut db,Query::Pools{})?["data"][0]["reserved"],2);
    assert!(ledger::release(&mut db,&b,"invalid").is_err());
    ledger::observe(&mut db,&b,"receipt",Observation::Reconciled(Outcome::Succeeded,StopProof{
        instance:"instance".into(),process_tree:"tree".into(),jobs:"jobs".into(),child_agents:"children".into(),
        remote_runs:"remote".into(),other_writers:"writers".into(),reconciliation:"receipt".into(),
    }))?;
    b.seq += 1;
    assert!(ledger::release(&mut db,&b,"no-checkpoint").is_err());
    let output = "b".repeat(40);
    let artifact = checkpoint::deposit(&db,b"synthetic")?;
    let test = checkpoint::deposit(&db,&serde_json::to_vec(&json!({"schema":1,"dispatch":a.dispatch,
        "output":output,"test":"unit","exit":0,"artifacts":{"binary":artifact}}))?)?;
    let digest = checkpoint::save(&mut db,&b,0,Work {
        output:Some(output), done:vec!["code".into()], remaining:vec![], blockers:vec![],
        files:vec![], patch:None, evidence:"fixture".into(), artifacts:[("binary".into(),artifact)].into(),
        tests:[("unit".into(),test)].into(),recipient:"b".into(),access:"offline".into(),
    })?;
    ledger::release(&mut db,&b,"approved")?;
    assert_eq!(p.query(&mut db,Query::Reservations{task:1})?["data"][0]["state"],"settled");
    assert_eq!(p.query(&mut db,Query::Pools{})?["data"][0]["reserved"],0);
    blocked(&p.evaluate(&mut db,2)?,"a","quota_stale");
    let u = Usage { started:None,ended:None,tokens:None,cost_micros:None,interventions:None,rework:None,
        tests:Some(true),delivery:Some("candidate".into()),failure:None,source:Source::Synthetic,evidence:"unit".into() };
    record_usage(&db,&a.dispatch,&u)?;
    assert!(record_usage(&db,&a.dispatch,&u).is_err());
    let row = &p.query(&mut db,Query::Usage{task:1})?["data"][0];
    assert_eq!(row["pool"],"shared");
    assert_eq!(row["agent"],"a");
    assert!(row["usage"]["tokens"].is_null() && row["usage"]["cost_micros"].is_null());
    for (key,verdict) in [("review",checkpoint::Verdict::ReviewPassed),("human",checkpoint::Verdict::Accepted)] {
        checkpoint::decide(&mut db,&a.dispatch,&digest,"other",key,verdict)?;
    }
    let d = p.evaluate(&mut db,2)?;
    let history = &d.rejected.iter().find(|c|c.runtime==rtid("a")).unwrap().factors.verified_deliveries;
    assert_eq!(history,&[a.dispatch.clone()]);
    Ok(())
}

#[test]
fn expired_or_changed_hold_cannot_claim_or_self_release() -> Result<()> {
    let mut db = setup_db()?;
    let p = fixture(&mut db)?;
    let d = p.evaluate(&mut db,1)?;
    p.reserve(&mut db,&d)?;
    let mut s = sample(&db,"day");
    s.observed += 1;
    observe_quota(&db,&poolid("shared"),&s)?;
    assert!(p.claim_reserved(&mut db,1,&rtid("a")).is_err());
    db.execute("UPDATE reservations SET expires=unixepoch()-1",[])?;
    let file = path();
    db.execute("VACUUM INTO ?",[file.to_str().unwrap()])?;
    let mut db = Store::open(&file)?.0;
    assert_eq!(p.query(&mut db,Query::Pools{})?["data"][0]["reserved"],2);
    assert!(p.claim_reserved(&mut db,1,&rtid("a")).is_err());
    let a = d.intent.unwrap();
    cancel_unstarted(&mut db,&a.dispatch,&a.fingerprint,"confirmed not started")?;
    Ok(())
}

#[test]
fn review_preserves_authority_and_ipc_has_no_grants() -> Result<()> {
    let mut db = setup_db()?;
    let p = fixture(&mut db)?;
    let mut task = task_spec();
    task.risk_review = false;
    task.complexity = 1;
    let mut demand = p.jobs[&1].demand.clone();
    demand.risk = Risk::Reversible;
    assert!(!review(&task,&demand).independent);
    demand.authority = Authority::R3;
    demand.risk = Risk::Security;
    demand.after_fix = true;
    let check = review(&task,&demand);
    assert!(check.authority==Authority::R3 && check.independent && check.scope=="specialist_delta");
    for kind in ["claim","cancel","release","observe","install","approve","reserve","record_usage"] {
        assert!(serde_json::from_value::<Query>(json!({"kind":kind})).is_err());
    }
    assert!(serde_json::from_value::<Query>(json!({"kind":"evaluate","task":1,"permit":"x"})).is_err());
    assert_eq!(p.query(&mut db,Query::Agents{task:1})?["data"].as_array().unwrap().len(),5);
    assert_eq!(p.query(&mut db,Query::Policy{})?["data"]["version"],1);
    assert!(Planner::default().evaluate(&mut db,1)?.blocked);
    assert_eq!(db.query_row("SELECT count(*) FROM attempts",[],|r|r.get::<_,i64>(0))?,0);
    Ok(())
}

#[test]
fn concurrency_floor_dependencies_and_runtime_exit() -> Result<()> {
    let mut db = setup_db()?;
    let mut p = fixture(&mut db)?;
    configure(&db,p.hub.registry(),&poolid("shared"),1,&Limits{concurrency:1,..limits(8)})?;
    let d = p.evaluate(&mut db,1)?;
    p.reserve(&mut db,&d)?;
    blocked(&p.evaluate(&mut db,2)?,"b","concurrency");
    install(&db,2,&Policy{reserve:[(poolid("solo"),3)].into(),..Default::default()})?;
    blocked(&p.evaluate(&mut db,2)?,"c","reserve_floor");
    assert!(p.claim_reserved(&mut db,1,&rtid("a")).is_err());
    let a = d.intent.unwrap();
    cancel_unstarted(&mut db,&a.dispatch,&a.fingerprint,"policy changed")?;
    offer(&mut p,"b").resource.availability = continuity::Availability::Unavailable;
    blocked(&p.evaluate(&mut db,1)?,"b","AgentUnavailable");
    db.execute("INSERT INTO edges VALUES(2,3)",[])?;
    assert!(p.evaluate(&mut db,2)?.blocked);
    Ok(())
}

#[test]
fn migration_from_v4_preserves_task_and_rolls_back_partial_schema() -> Result<()> {
    let original = path();
    let mut db = Connection::open(&original)?;
    db.execute_batch(include_str!("../schema.sql"))?;
    db.execute_batch("ALTER TABLE turns ADD COLUMN runtime_id TEXT; ALTER TABLE turns ADD COLUMN request_id TEXT;
        CREATE UNIQUE INDEX turn_request ON turns(request_id);")?;
    db.execute_batch(include_str!("../continuity/schema.sql"))?;
    db.execute("INSERT INTO projects(name) VALUES('project')",[])?;
    continuity::request(&mut db,continuity::Request::Create {project:1,goal:continuity::Goal{
        objective:"old".into(),scope:"old".into(),constraints:"offline".into(),criteria:vec!["code".into()]}})?;
    add_task(&mut db,"old")?;
    let before = ledger::contract_digest(&db,1)?;
    drop(db);
    let copy = path();
    std::fs::copy(&original,&copy)?;
    let upgraded = Store::open(&copy)?.0;
    assert_eq!(upgraded.query_row("PRAGMA user_version",[],|r|r.get::<_,i64>(0))?,5);
    assert_eq!(ledger::contract_digest(&upgraded,1)?,before);
    assert_eq!(upgraded.query_row("PRAGMA integrity_check",[],|r|r.get::<_,String>(0))?,"ok");
    let bad = path();
    std::fs::copy(&original,&bad)?;
    Connection::open(&bad)?.execute_batch("CREATE TABLE reservations(sentinel)")?;
    assert!(Store::open(&bad).is_err());
    let db = Connection::open(&bad)?;
    assert_eq!(db.query_row("PRAGMA user_version",[],|r|r.get::<_,i64>(0))?,4);
    assert_eq!(db.query_row("SELECT count(*) FROM sqlite_master WHERE name='pool_limits'",[],|r|r.get::<_,i64>(0))?,0);
    assert_eq!(ledger::contract_digest(&Connection::open(&original)?,1)?,before);
    Ok(())
}

#[test]
fn runtime_health_and_credible_estimates_drive_fallback() -> Result<()> {
    let mut db = setup_db()?;
    let mut planner = fixture(&mut db)?;
    let estimate = |value, grade| Estimate {value, grade, evidence: "fixture".into()};
    offer(&mut planner,"a").micros = Some(estimate(1,Grade::Estimated));
    offer(&mut planner,"b").micros = Some(estimate(2,Grade::Observed));
    offer(&mut planner,"c").micros = Some(estimate(3,Grade::Observed));
    let d = planner.evaluate(&mut db,1)?;
    assert_eq!(d.intent.unwrap().runtime,rtid("b"));
    offer(&mut planner,"b").valid_until = now(&db)-1;
    let d = planner.evaluate(&mut db,1)?;
    blocked(&d,"b","runtime_evidence_stale");
    assert_eq!(d.intent.unwrap().runtime,rtid("c"));
    install(&db,2,&Policy{max_micros:Some(1),..Default::default()})?;
    let d = planner.evaluate(&mut db,1)?;
    assert_eq!(d.intent.unwrap().runtime,rtid("a"));
    assert!(planner.query(&mut db,Query::Reservations{task:1})?["data"].as_array().unwrap().is_empty());
    Ok(())
}

#[test]
fn unmet_dependencies_and_mixed_attempts_block_before_sorting() -> Result<()> {
    let mut db = setup_db()?;
    let mut planner = fixture(&mut db)?;
    db.execute("INSERT INTO edges VALUES(1,2)",[])?;
    for o in planner.jobs.get_mut(&1).unwrap().offers.values_mut() {
        o.intent.contract_digest = ledger::contract_digest(&db,1)?;
        o.intent.permit.push_str("-new");
        ledger::register(&db,&o.intent,"operator",now(&db)+600)?;
    }
    let d = planner.evaluate(&mut db,1)?;
    assert!(d.blocked && d.intent.is_none());
    blocked(&d,"a","core/dependencies");
    offer(&mut planner,"b").intent.stage = "other".into();
    assert!(planner.evaluate(&mut db,1)?.blockers.contains(&"mixed_attempts".into()));
    Ok(())
}

#[test]
fn two_holds_in_same_pool_debit_both_windows_and_stop_at_limit() -> Result<()> {
    let mut db = setup_db()?;
    let p = fixture(&mut db)?;
    let mut s = sample(&db,"week");
    s.remaining = Some(4);
    s.status = Quota::Limited;
    s.observed += 1;
    observe_quota(&db,&poolid("shared"),&s)?;
    install(&db,2,&Policy{preferred:vec![rtid("a"),rtid("b")],..Default::default()})?;
    for task in [1,2] {
        let d = p.evaluate(&mut db,task)?;
        p.reserve(&mut db,&d)?;
    }
    let d = p.evaluate(&mut db,3)?;
    blocked(&d,"a","quota_insufficient");
    blocked(&d,"b","concurrency");
    assert_eq!(d.intent.unwrap().runtime,rtid("c"));
    assert_eq!(p.query(&mut db,Query::Pools{})?["data"][0]["remaining"],0);
    // A hold does not become unusable just because a different task reserved the remaining space.
    p.claim_reserved(&mut db,1,&rtid("a"))?;
    Ok(())
}

#[test]
fn managed_workspace_rejects_spoofed_pool_and_changed_estimate() -> Result<()> {
    let mut db = setup_db()?;
    let mut p = fixture(&mut db)?;
    let o = &p.jobs[&1].offers[&rtid("a")];
    assert!(ledger::claim(&mut db,&o.intent,&resource("a","invented"),&baseline()).is_err());
    let d = p.evaluate(&mut db,1)?;
    p.reserve(&mut db,&d)?;
    offer(&mut p,"a").micros = Some(Estimate { value: 8, grade: Grade::Estimated, evidence: "changed".into() });
    assert!(p.claim_reserved(&mut db,1,&rtid("a")).is_err());
    assert_eq!(p.query(&mut db,Query::Reservations{task:1})?["data"][0]["state"],"reserved");
    Ok(())
}

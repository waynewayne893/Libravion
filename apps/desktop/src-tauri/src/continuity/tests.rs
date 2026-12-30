use super::*;
use super::{checkpoint::*, ledger::*, Observation::*};
use crate::store::Store;
use std::sync::{Arc, Barrier};

fn path() -> std::path::PathBuf {
    std::env::temp_dir().join(format!("continuity-{}-{}.db", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()))
}
fn goal(title: &str) -> Goal {
    Goal {objective: title.into(), scope: "offline".into(), constraints: "no dispatch".into(), criteria: vec!["code".into()]}
}
fn baseline() -> Baseline {
    Baseline {repository: "org/project".into(), branch: "work".into(), worktree: "w1".into(), sha: "a".repeat(40)}
}
fn task(name: &str) -> Request {
    Request::Task {goal: 1, version: 1, logical: name.into(), dependencies: vec![], spec: Task {
        scope: "module".into(), criteria: vec!["code".into()], baseline: baseline(), sources: vec!["src/lib.rs".into()],
        decisions: vec![], risks: vec![], tests: vec!["unit".into()], deliverables: vec!["binary".into()],
        risk_review: true, human: true, capability: "rust".into(), complexity: 2}}
}
fn setup(db: &mut Connection) -> Result<()> {
    db.execute("INSERT INTO projects(name) VALUES('project')", [])?;
    request(db, Request::Create {project: 1, goal: goal("first")})?;
    request(db, task("draft"))?;
    Ok(())
}
fn fixture() -> Result<Connection> {
    let mut db = Store::open(":memory:".as_ref())?.0;
    setup(&mut db)?;
    Ok(db)
}
fn resource(agent: &str) -> Resource {
    Resource {agent: agent.into(), capabilities: vec!["rust".into()], availability: Availability::Available,
        quota: Availability::Available, pool: Some("shared".into()), profiles: vec!["offline".into()], capacity: 2}
}
fn intent(db: &Connection, name: &str) -> Intent {
    Intent {task: 1, expected_epoch: 0, stage: "build".into(), attempt: 1, dispatch: format!("d-{name}"), instance: format!("e-{name}"),
        agent: name.into(), runtime: "r".into(), session: None, thread: None, request: None, turn: None, baseline: baseline(), candidate: None,
        params_digest: hash(b"args"), permit: format!("permit-{name}"), contract_digest: contract_digest(db, 1).unwrap(), resume_digest: None}
}
fn grant(db: &Connection, i: &Intent) -> Result<()> { register(db, i, "operator", scalar(db, "SELECT unixepoch()+600", [])?) }
fn start(db: &mut Connection) -> Result<Binding> {
    let i = intent(db, "a");
    grant(db, &i)?;
    let mut b = claim(db, &i, &resource("a"), &baseline())?;
    observe(db, &b, "started", Started)?;
    b.seq += 1;
    Ok(b)
}
use settlement::{fixture_proof,fixture_approval};

fn work(db: &Connection, b: &Binding) -> Result<Work> {
    let artifact = deposit(db, b"release")?;
    let output = "b".repeat(40);
    let test = deposit(db, &serde_json::to_vec(&json!({"schema": 1, "dispatch": b.dispatch, "output": output,
        "test": "unit", "exit": 0, "artifacts": {"binary": artifact}}))?)?;
    Ok(Work {output: Some(output), done: vec!["code".into()], remaining: vec![], blockers: vec![], files: vec!["src/lib.rs".into()],
        patch: Some(deposit(db, b"patch")?), evidence: "report".into(), artifacts: [("binary".into(), artifact)].into(),
        tests: [("unit".into(), test)].into(), recipient: "b".into(), access: "offline".into()})
}
fn finish(db: &mut Connection, b: &mut Binding) -> Result<String> {
    let proof = fixture_proof(db,b,None,Outcome::Succeeded)?;
    observe(db, b, "stop", Reconciled(Outcome::Succeeded, proof))?;
    b.seq += 1;
    let w = work(db, b)?;
    let digest = save(db, b, 0, w)?;
    fixture_approval(db,b,"decision",None)?;
    release(db, b, "decision")?;
    Ok(digest)
}
fn next(db: &Connection, digest: String) -> Intent {
    Intent {expected_epoch: 1, attempt: 2, resume_digest: Some(digest), ..intent(db, "b")}
}
#[test]
fn restart_pins_original_revision() -> Result<()> {
    let file = path();
    {
        let mut db = Store::open(&file)?.0;
        setup(&mut db)?;
        request(&mut db, Request::Revise {id: 1, version: 1, goal: goal("second")})?;
        assert!(request(&mut db, Request::Revise {id: 1, version: 1, goal: goal("lost")}).is_err());
    }
    let mut db = Store::open(&file)?.0;
    let list = request(&mut db, Request::List {project: 1})?;
    assert_eq!(list["goals"][0]["history"][1]["goal"]["objective"], "second");
    let inspect = request(&mut db, Request::Inspect {task: 1, baseline: baseline()})?;
    assert_eq!(inspect["fixed"]["contract"]["objective"], "first");
    assert_eq!(inspect["current_goal"]["contract"]["objective"], "second");
    for (n, state) in ["paused", "active", "cancelled", "archived"].iter().enumerate() {
        request(&mut db, Request::Lifecycle {id: 1, version: n as i64+2, state: state.to_string()})?;
    }
    assert!(start(&mut db).is_err());
    Ok(())
}
#[test]
fn draft_alias_and_cycle() -> Result<()> {
    let mut db = fixture()?;
    assert!(request(&mut db, task("draft")).is_err());
    request(&mut db, task("other"))?;
    bind_issue(&db, 1, "Owner/Repo#1")?;
    bind_issue(&db, 1, "owner/repo#2")?;
    assert!(bind_issue(&db, 2, "owner/repo#1").is_err());
    request(&mut db, Request::Depend {task: 1, dependency: 2})?;
    assert!(request(&mut db, Request::Depend {task: 2, dependency: 1}).is_err());
    assert!(request(&mut db, Request::Depend {task: 2, dependency: 99}).is_err());
    assert!(start(&mut db).is_err());
    assert_eq!(scalar(&db, "SELECT epoch FROM tasks WHERE id=1", [])?, 0);
    Ok(())
}
#[test]
fn independent_connections_race_cross_stage() -> Result<()> {
    let file = path();
    let mut db = Store::open(&file)?.0;
    setup(&mut db)?;
    let a = intent(&db, "a");
    let b = Intent {stage: "review".into(), ..intent(&db, "b")};
    grant(&db, &a)?;
    grant(&db, &b)?;
    drop(db);
    let gate = Arc::new(Barrier::new(2));
    let joins = [a, b].map(|i|{
        let gate = gate.clone();
        let f = file.clone();
        std::thread::spawn(move || {
            let mut c = Connection::open(f).unwrap();
            gate.wait();
            claim(&mut c, &i, &resource(&i.agent), &baseline()).is_ok()
        })
    });
    assert_eq!(joins.map(|j|j.join().unwrap()).iter().filter(|v|**v).count(), 1);
    let db = Connection::open(file)?;
    assert_eq!(scalar(&db, "SELECT count(*) FROM attempts WHERE ownership='HELD'", [])?, 1);
    assert_eq!(scalar(&db, "SELECT count(*) FROM journal WHERE kind='intent'", [])?, 1);
    Ok(())
}
#[test]
fn lost_ack_duplicate_and_rollback() -> Result<()> {
    let mut db = fixture()?;
    let i = intent(&db, "a");
    grant(&db, &i)?;
    db.execute_batch("CREATE TRIGGER fault BEFORE INSERT ON journal BEGIN SELECT raise(ABORT,'fault'); END;")?;
    assert!(claim(&mut db, &i, &resource("a"), &baseline()).is_err());
    assert_eq!(scalar(&db, "SELECT epoch FROM tasks", [])?, 0);
    db.execute_batch("DROP TRIGGER fault")?;
    let b = claim(&mut db, &i, &resource("a"), &baseline())?;
    assert!(claim(&mut db, &i, &resource("a"), &baseline()).is_err());
    assert_eq!(lookup(&db, &i.dispatch)?["instance"], b.instance);
    observe(&mut db, &b, "same", Started)?;
    assert!(observe(&mut db, &b, "same", Started).is_err());
    assert!(observe(&mut db, &Binding {seq: 1, ..b}, "again", Started).is_err());
    assert_eq!(scalar(&db, "SELECT count(*) FROM attempts", [])?, 1);
    Ok(())
}
#[test]
fn quota_pause_and_partial_stop_keep_ownership() -> Result<()> {
    let mut db = fixture()?;
    let mut b = start(&mut db)?;
    observe(&mut db, &b, "quota", Exhausted)?;
    b.seq += 1;
    assert_eq!(lookup(&db, &b.dispatch)?["pause"], "quota");
    observe(&mut db, &b, "local", LocalStop)?;
    b.seq += 1;
    assert!(release(&mut db, &b, "bad").is_err());
    let mut p = fixture_proof(&mut db,&b,None,Outcome::Cancelled)?;
    p.remote_runs.clear();
    assert!(observe(&mut db, &b, "partial", Reconciled(Outcome::Cancelled, p)).is_err());
    b.seq += 1;
    observe(&mut db, &b, "terminal", Terminal(Outcome::Cancelled))?;
    b.seq += 1;
    assert!(release(&mut db, &b, "no").is_err());
    assert_eq!(lookup(&db, &b.dispatch)?["ownership"], "RELEASE_PENDING");
    let i = next(&db, "0".repeat(64));
    grant(&db, &i)?;
    assert!(claim(&mut db, &i, &resource("b"), &baseline()).is_err());
    Ok(())
}
#[test]
fn crash_child() -> Result<()> {
    if let Some(file) = std::env::var_os("M4_TEST_CHILD_DB") {
        let mut db = Store::open(std::path::Path::new(&file))?.0;
        setup(&mut db)?;
        let b = start(&mut db)?;
        let w = work(&db, &b)?;
        save(&mut db, &b, 0, w)?;
        db.execute_batch("BEGIN IMMEDIATE; UPDATE attempts SET ownership='RELEASED'")?;
        std::process::exit(71);
    }
    Ok(())
}
#[test]
fn hard_exit_reopens_unknown_and_fenced() -> Result<()> {
    let f = path();
    let status = std::process::Command::new(std::env::current_exe()?).args(["--exact", "continuity::tests::crash_child"])
        .env("M4_TEST_CHILD_DB", &f).status()?;
    assert_eq!(status.code(), Some(71));
    let mut db = Store::open(&f)?.0;
    let a = lookup(&db, "d-a")?;
    assert_eq!(a["execution"], "UNKNOWN");
    assert_eq!(a["ownership"], "HELD");
    let (_, digest) = read(&db, "d-a")?;
    let i = next(&db, digest);
    grant(&db, &i)?;
    assert!(claim(&mut db, &i, &resource("b"), &baseline()).is_err());
    Ok(())
}
#[test]
fn authorized_handoff_readback_late_result() -> Result<()> {
    let mut db = fixture()?;
    let mut b = start(&mut db)?;
    let digest = finish(&mut db, &mut b)?;
    let mut i = next(&db, digest);
    assert!(claim(&mut db, &i, &resource("b"), &baseline()).is_err());
    grant(&db, &i)?;
    let mut drift = baseline();drift.sha = "c".repeat(40);
    let state = request(&mut db, Request::Inspect {task: 1, baseline: drift.clone()})?;
    assert_eq!(state["blocks"][0], "baseline_changed");
    assert!(claim(&mut db, &i, &resource("b"), &drift).is_err());
    i.baseline = drift;
    assert!(claim(&mut db, &i, &resource("b"), &baseline()).is_err());
    i.baseline = baseline();
    let new = claim(&mut db, &i, &resource("b"), &baseline())?;
    assert_eq!(new.epoch, 2);
    assert_eq!(latest(&db, 1)?["attempt"], 2);
    assert!(observe(&mut db, &b, "late", Terminal(Outcome::Failed)).is_err());
    assert_eq!(scalar(&db, "SELECT count(*) FROM journal WHERE kind='late'", [])?, 1);
    assert_eq!(latest(&db, 1)?["execution"], "NOT_STARTED");
    assert_eq!(lookup(&db, "d-a")?["execution"], "SUCCEEDED");
    Ok(())
}
#[test]
fn stale_revoked_unknown_resource_and_bad_recipient() -> Result<()> {
    let mut db = fixture()?;
    let mut b = start(&mut db)?;
    let digest = finish(&mut db, &mut b)?;
    let i = next(&db, digest);
    grant(&db, &i)?;
    let mut r = resource("b");r.pool = None;
    assert_eq!(r.evaluate(&spec(&db, 1)?).eligibility, Availability::Unknown);
    assert!(claim(&mut db, &i, &r, &baseline()).is_err());
    let wrong = Intent {expected_epoch: 1, attempt: 2, resume_digest: i.resume_digest.clone(), ..intent(&db, "c")};
    grant(&db, &wrong)?;
    assert!(claim(&mut db, &wrong, &resource("c"), &baseline()).is_err());
    revoke(&db, &i.permit)?;
    assert!(claim(&mut db, &i, &resource("b"), &baseline()).is_err());
    assert_eq!(latest(&db, 1)?["epoch"], 1);
    Ok(())
}
#[test]
fn missing_damaged_or_substituted_checkpoint() -> Result<()> {
    for sql in ["DELETE FROM checkpoints", "UPDATE checkpoints SET body='{}'", "UPDATE evidence SET content=x'00'",
        "UPDATE attempts SET instance='other'", "UPDATE attempts SET checkpoint=0"]{
        let mut db = fixture()?;
        let mut b = start(&mut db)?;
        let digest = finish(&mut db, &mut b)?;
        let i = next(&db, digest);
        grant(&db, &i)?;
        db.execute_batch(sql)?;
        assert!(read(&db, "d-a").is_err(), "{sql}");
        assert!(claim(&mut db, &i, &resource("b"), &baseline()).is_err(), "{sql}");
    }
    Ok(())
}
#[test]
fn versioned_checkpoint_and_stop_freshness() -> Result<()> {
    let mut db = fixture()?;
    let mut b = start(&mut db)?;
    let w = work(&db, &b)?;
    let first = save(&mut db, &b, 0, w.clone())?;
    assert!(save(&mut db, &b, 0, w.clone()).is_err());
    let proof = fixture_proof(&mut db,&b,None,Outcome::Failed)?;
    observe(&mut db, &b, "positive", Reconciled(Outcome::Failed, proof))?;
    b.seq += 1;
    assert!(release(&mut db, &b, "stale").is_err());
    let second = save(&mut db, &b, 1, w)?;
    assert_ne!(first, second);
    assert_eq!(scalar(&db, "SELECT count(*) FROM checkpoints", [])?, 2);
    observe(&mut db, &b, "runtime", RuntimeExit)?;
    b.seq += 1;
    assert!(release(&mut db, &b, "unresolved").is_err());
    Ok(())
}
#[test]
fn conflicting_evidence_freezes_release() -> Result<()> {
    let mut db = fixture()?;
    let mut b = start(&mut db)?;
    let proof = fixture_proof(&mut db,&b,None,Outcome::Succeeded)?;
    observe(&mut db, &b, "stop", Reconciled(Outcome::Succeeded, proof))?;
    b.seq += 1;
    let w = work(&db, &b)?;
    save(&mut db, &b, 0, w)?;
    assert!(observe(&mut db, &b, "contradiction", Terminal(Outcome::Failed)).is_err());
    b.seq += 1;
    assert!(release(&mut db, &b, "no").is_err());
    assert_eq!(latest(&db, 1)?["conflict"], 1);
    Ok(())
}
#[test]
fn completion_needs_distinct_decisions_and_bytes() -> Result<()> {
    let mut db = fixture()?;
    let mut b = start(&mut db)?;
    let digest = finish(&mut db, &mut b)?;
    assert_eq!(latest(&db, 1)?["status"]["execution"], "succeeded");
    assert!(complete(&db, 1).is_err());
    assert!(decide(&mut db, "d-a", &digest, "a", "self", Verdict::Accepted).is_err());
    decide(&mut db, "d-a", &digest, "reviewer", "review", Verdict::ReviewPassed)?;
    assert!(complete(&db, 1).is_err());
    decide(&mut db, "d-a", &digest, "human", "approval", Verdict::Accepted)?;
    complete(&db, 1)?;
    request(&mut db, Request::Lifecycle {id: 1, version: 1, state: "completed".into()})?;
    db.execute("DELETE FROM evidence WHERE digest=?", [hash(b"release")])?;
    assert!(complete(&db, 1).is_err());
    Ok(())
}
#[test]
fn ordinary_task_needs_real_test_record_not_pass_text() -> Result<()> {
    for pass in [false, true]{
        let mut db = fixture()?;
        db.execute_batch("UPDATE tasks SET spec=json_set(spec,'$.risk_review',json('false'),'$.human',json('false'))")?;
        let mut b = start(&mut db)?;
        let proof = fixture_proof(&mut db,&b,None,Outcome::Succeeded)?;
        observe(&mut db, &b, "stop", Reconciled(Outcome::Succeeded, proof))?;
        b.seq += 1;
        let mut w = work(&db, &b)?;
        if !pass {w.tests.insert("unit".into(), deposit(&db, b"PASS")?);}
        save(&mut db, &b, 0, w)?;
        fixture_approval(&mut db,&b,"decision",None)?;
        release(&mut db, &b, "decision")?;
        assert_eq!(complete(&db, 1).is_ok(), pass);
    }
    Ok(())
}
#[test]
fn v3_copy_preserves_workspace_and_rolls_back_on_error() -> Result<()> {
    let original = path();
    {
        let db = Connection::open(&original)?;
        db.execute_batch(include_str!("../schema.sql"))?;
        db.execute_batch("ALTER TABLE turns ADD COLUMN runtime_id TEXT; ALTER TABLE turns ADD COLUMN request_id TEXT;
        CREATE UNIQUE INDEX turn_request ON turns(request_id); PRAGMA user_version=3;
        INSERT INTO projects VALUES(1,'project'); INSERT INTO sessions VALUES(1,1,'name','thread');
        INSERT INTO resources(project,name,body) VALUES(1,'name','body');
        INSERT INTO turns(session,native_id,prompt,reply,state,runtime_id,request_id) VALUES(1,'turn','q','a','completed','runtime','request');
        UPDATE selection SET project=1,session=1;")?;
    }
    let original_hash = hash(&std::fs::read(&original)?);
    let copy = path();std::fs::copy(&original, &copy)?;
    for _ in 0..2 {
        let db = Store::open(&copy)?.0;
        assert_eq!(scalar(&db, "PRAGMA user_version", [])?, i64::from(crate::store::WORKSPACE_SCHEMA_VERSION));
        assert_eq!(scalar(&db, "SELECT count(*) FROM turns JOIN sessions ON turns.session=sessions.id JOIN resources USING(project)
            JOIN selection ON selection.session=sessions.id WHERE thread='thread' AND runtime_id='runtime' AND request_id='request'
            AND prompt='q' AND reply='a' AND body='body'", [])?, 1);
        assert_eq!(scalar(&db, "SELECT count(*) FROM pragma_foreign_key_check", [])?, 0);
    }
    let bad = path();std::fs::copy(&original, &bad)?;
    Connection::open(&bad)?.execute_batch("CREATE TABLE attempts(sentinel)")?;
    assert!(Store::open(&bad).is_err());
    let db = Connection::open(&bad)?;
    assert_eq!(scalar(&db, "PRAGMA user_version", [])?, 3);
    assert_eq!(scalar(&db, "SELECT count(*) FROM sqlite_master WHERE name='goals'", [])?, 0);
    assert_eq!(original_hash, hash(&std::fs::read(&original)?));
    Ok(())
}
#[test]
fn ipc_cannot_supply_stop_or_authority() -> Result<()> {
    for kind in ["approve", "release", "claim", "decide", "stop", "deposit"]{
        assert!(serde_json::from_value::<Request>(json!({"kind": kind})).is_err());
    }
    assert!(serde_json::from_value::<Request>(json!({"kind": "list", "project": 1, "authorized": true})).is_err());
    Ok(())
}

#[test]
fn stale_contradiction_and_missing_proof_are_fenced() -> Result<()> {
    for stale in [true, false] {
        let mut db = fixture()?;
        let mut b = start(&mut db)?;
        let old = b.clone();
        let proof = fixture_proof(&mut db,&b,None,Outcome::Succeeded)?;
        observe(&mut db, &b, "stop", Reconciled(Outcome::Succeeded, proof))?;
        b.seq += 1;
        let w = work(&db, &b)?;
        save(&mut db, &b, 0, w)?;
        fixture_approval(&mut db,&b,"invalid",None)?;
        if stale {
            assert!(observe(&mut db, &old, "stale", Terminal(Outcome::Failed)).is_err());
            assert_eq!(lookup(&db, &b.dispatch)?["conflict"], 1);
            b.seq += 1;
        } else {
            db.execute("UPDATE journal SET detail='[]' WHERE event='stop'", [])?;
        }
        assert!(release(&mut db, &b, "invalid").is_err());
    }
    Ok(())
}

#[test]
fn independent_stage_counter_and_dispatch_binding() -> Result<()> {
    let mut db = fixture()?;
    let mut b = start(&mut db)?;
    let digest = finish(&mut db, &mut b)?;
    let i = Intent {expected_epoch: 1, stage: "verify".into(), resume_digest: Some(digest), ..intent(&db, "b")};
    grant(&db, &i)?;
    let second = claim(&mut db, &i, &resource("b"), &baseline())?;
    assert_eq!(latest(&db, 1)?["attempt"], 1);
    assert_eq!(second.epoch, 2);
    let changed = Intent {instance: "different".into(), ..i};
    assert!(claim(&mut db, &changed, &resource("b"), &baseline()).is_err());
    assert_eq!(latest(&db, 1)?["conflict"], 1);
    Ok(())
}

#[test]
fn offline_ipc_contract_keeps_runtime_out_of_manifest() -> Result<()> {
    let mut db = fixture()?;
    db.execute_batch("INSERT INTO sessions(id,name) VALUES(1,'private');
        INSERT INTO turns(session,prompt,state) VALUES(1,'sensitive-message','note');")?;
    let req = serde_json::from_value(json!({"kind": "inspect", "task": 1, "baseline": baseline()}))?;
    let manifest = request(&mut db, req)?;
    assert_eq!(manifest["fixed"]["spec"]["sources"][0], "src/lib.rs");
    assert!(!manifest.to_string().contains("sensitive-message"));
    Ok(())
}

fn reviewed_stop(db: &mut Connection, b: &mut Binding) -> Result<()> {
    let proof = fixture_proof(db,b,None,Outcome::Succeeded)?;
    observe(db,b,"reconciled",Reconciled(Outcome::Succeeded,proof))?;
    b.seq += 1;
    let w = work(db,b)?;
    save(db,b,0,w)?;
    fixture_approval(db,b,"reviewed",None)
}

#[test]
fn stop_record_and_every_nested_witness_must_survive_review() -> Result<()> {
    for sql in [
        "UPDATE journal SET detail=json_remove(detail,'$[1].reconciled[1].remote_runs') WHERE event='reconciled'",
        "UPDATE stop_records SET body=json_remove(body,'$.facts.jobs')",
        "UPDATE stop_records SET digest=lower(hex(randomblob(32)))",
        "UPDATE stop_records SET body=json_set(body,'$.target.instance','other')",
        "UPDATE evidence SET content=x'00' WHERE digest=(SELECT json_extract(body,'$.facts.remote_runs') FROM stop_records)",
        "UPDATE evidence SET content=x'00' WHERE digest=(SELECT json_extract(CAST(content AS TEXT),'$.attachment') FROM evidence
          WHERE digest=(SELECT json_extract(body,'$.facts.jobs') FROM stop_records))",
        "UPDATE release_decisions SET body=json_set(body,'$.actor','changed')",
    ] {
        let mut db = fixture()?;
        let mut b = start(&mut db)?;
        reviewed_stop(&mut db,&mut b)?;
        assert_eq!(db.execute(sql,[])?,1);
        assert!(release(&mut db,&b,"reviewed").is_err(),"{sql}");
        assert_eq!(lookup(&db,&b.dispatch)?["ownership"],"RELEASE_PENDING");
    }
    Ok(())
}

#[test]
fn cross_execution_and_scope_replay_are_not_proofs() -> Result<()> {
    let mut db = fixture()?;
    let a = start(&mut db)?;
    let mut proof = fixture_proof(&mut db,&a,None,Outcome::Succeeded)?;
    request(&mut db,task("second"))?;
    let mut i = intent(&db,"other");
    i.task=2;
    i.contract_digest=contract_digest(&db,2)?;
    grant(&db,&i)?;
    let b = claim(&mut db,&i,&resource("other"),&baseline())?;
    assert!(observe(&mut db,&b,"wrong",Reconciled(Outcome::Succeeded,proof.clone())).is_err());
    assert_eq!(lookup(&db,&b.dispatch)?["stop"],"STOP_UNKNOWN");
    proof.remote_runs = proof.jobs.clone();
    assert!(observe(&mut db,&a,"swapped",Reconciled(Outcome::Succeeded,proof)).is_err());
    assert_eq!(scalar(&db,"SELECT count(*) FROM stop_records",[])?,0);
    Ok(())
}

#[test]
fn revision_replacement_requires_new_decision_even_with_same_binding() -> Result<()> {
    let mut db = fixture()?;
    let mut b = start(&mut db)?;
    reviewed_stop(&mut db,&mut b)?;
    let mut revised = work(&db,&b)?;
    revised.recipient = "other".into();
    save(&mut db,&b,1,revised)?;
    assert!(release(&mut db,&b,"reviewed").is_err());
    assert!(fixture_approval(&mut db,&b,"reviewed",None).is_err());
    fixture_approval(&mut db,&b,"second-review",None)?;
    release(&mut db,&b,"second-review")?;
    assert!(release(&mut db,&b,"second-review").is_err());
    Ok(())
}

fn recovery_grant(db: &Connection, name: &str) -> Result<settlement::RecoveryPermit> {
    use settlement::Action;
    Ok(settlement::RecoveryPermit {
        reference:name.into(), issuer:"human".into(), authority:"offline decision 19".into(),
        expires:scalar(db,"SELECT unixepoch()+600",[])?,
        actions:[Action::Evidence,Action::Confirm,Action::Checkpoint,Action::Settle].into(),
    })
}

#[test]
fn expired_or_revoked_execution_can_only_be_settled() -> Result<()> {
    for revoked in [true,false] {
        let mut db = fixture()?;
        let i = intent(&db,"a");
        grant(&db,&i)?;
        let mut b = claim(&mut db,&i,&resource("a"),&baseline())?;
        if revoked { revoke(&db,&i.permit)?; }
        else { db.execute("UPDATE permits SET expires=unixepoch()-1",[])?; }
        let p = recovery_grant(&db,"recovery")?;
        settlement::grant_recovery(&mut db,&b,&p)?;
        assert!(observe(&mut db,&b,"start",Started).is_err());
        let mut reused = i.clone();
        reused.permit=p.reference.clone();
        assert!(grant(&db,&reused).is_err());
        assert!(authorized(&db,&reused).is_err());
        assert!(fixture_proof(&mut db,&b,None,Outcome::Cancelled).is_err());
        let recovery = Some(p.reference.as_str());
        let proof = fixture_proof(&mut db,&b,recovery,Outcome::Cancelled)?;
        assert!(observe(&mut db,&b,"denied",Reconciled(Outcome::Cancelled,proof.clone())).is_err());
        recover_stop(&mut db,&b,"late-stop",Outcome::Cancelled,proof,&p.reference)?;
        b.seq += 1;
        let w = work(&db,&b)?;
        assert!(save(&mut db,&b,0,w.clone()).is_err());
        let digest = save_with_permit(&mut db,&b,0,w,recovery)?;
        fixture_approval(&mut db,&b,"recover",recovery)?;
        release(&mut db,&b,"recover")?;
        assert!(authorized(&db,&i).is_err());
        let mut second = next(&db,digest);
        assert!(claim(&mut db,&second,&resource("b"),&baseline()).is_err());
        second.permit=p.reference.clone();
        assert!(grant(&db,&second).is_err());
        second.permit="fresh".into();
        grant(&db,&second)?;
        assert_eq!(claim(&mut db,&second,&resource("b"),&baseline())?.epoch,2);
    }
    Ok(())
}

#[test]
fn recovery_checks_scope_expiry_and_revocation_at_use() -> Result<()> {
    for revoke_now in [true,false] {
        let mut db = fixture()?;
        let mut b = start(&mut db)?;
        reviewed_stop(&mut db,&mut b)?;
        revoke(&db,"permit-a")?;
        let mut p = recovery_grant(&db,"limited")?;
        p.actions=[settlement::Action::Settle].into();
        let mut wrong = b.clone();
        wrong.epoch+=1;
        assert!(settlement::grant_recovery(&mut db,&wrong,&p).is_err());
        settlement::grant_recovery(&mut db,&b,&p)?;
        let w = work(&db,&b)?;
        assert!(save_with_permit(&mut db,&b,1,w,Some("limited")).is_err());
        assert!(fixture_proof(&mut db,&b,Some("limited"),Outcome::Succeeded).is_err());
        fixture_approval(&mut db,&b,"limited-release",Some("limited"))?;
        if revoke_now { settlement::revoke_recovery(&db,"limited")?; }
        else {
            // Explicit fixture clock jump after approval.
            db.execute_batch("DROP TRIGGER immutable_recovery;
                UPDATE recovery_permits SET issued=unixepoch()-10,expires=unixepoch()-1;")?;
        }
        assert!(release(&mut db,&b,"limited-release").is_err());
        assert_eq!(lookup(&db,&b.dispatch)?["ownership"],"RELEASE_PENDING");
    }
    Ok(())
}

#[test]
fn offline_evidence_rejects_text_or_mislabelled_provider() -> Result<()> {
    use settlement::{Scope,deposit_fact};
    let mut db = fixture()?;
    let b = start(&mut db)?;
    assert!(deposit_fact(&mut db,&b,None,Outcome::Succeeded,Scope::RemoteRuns,b"stopped").is_err());
    let raw = serde_json::to_vec(&json!({"schema":1,"origin":"provider","target":{
        "task":1,"stage":"build","attempt":1,"dispatch":b.dispatch,"instance":b.instance,"epoch":1,
        "outcome":"SUCCEEDED"},"scope":"remote_runs","result":"stopped","witness":"synthetic"}))?;
    assert!(deposit_fact(&mut db,&b,None,Outcome::Succeeded,Scope::RemoteRuns,&raw).is_err());
    assert_eq!(scalar(&db,"SELECT count(*) FROM journal WHERE kind='offline_fact'",[])?,0);
    Ok(())
}

#[test]
fn completion_checks_current_goal_execution_and_inspected_baseline() -> Result<()> {
    for mode in ["failed", "cancelled", "revised", "baseline"] {
        let mut db = fixture()?;
        let mut b = start(&mut db)?;
        if mode == "cancelled" {
            request(&mut db, Request::Lifecycle { id: 1, version: 1, state: "cancelled".into() })?;
        }
        let digest = if mode == "failed" {
            let proof = fixture_proof(&mut db, &b, None, Outcome::Failed)?;
            observe(&mut db, &b, "stop", Reconciled(Outcome::Failed, proof))?;
            b.seq += 1;
            let w = work(&db, &b)?;
            let digest = save(&mut db, &b, 0, w)?;
            fixture_approval(&mut db, &b, "decision", None)?;
            release(&mut db, &b, "decision")?;
            digest
        } else { finish(&mut db, &mut b)? };
        if matches!(mode, "failed" | "cancelled") {
            assert!(decide(&mut db, &b.dispatch, &digest, "human", "accept", Verdict::Accepted).is_err());
            continue;
        }
        decide(&mut db, &b.dispatch, &digest, "peer", "review", Verdict::ReviewPassed)?;
        decide(&mut db, &b.dispatch, &digest, "human", "accept", Verdict::Accepted)?;
        let mut base = baseline();
        if mode == "revised" {
            request(&mut db, Request::Revise { id: 1, version: 1, goal: goal("revision") })?;
        } else { base.sha = "f".repeat(40); }
        let view = request(&mut db, Request::Inspect { task: 1, baseline: base })?;
        assert_eq!(view["complete"], false);
    }
    Ok(())
}

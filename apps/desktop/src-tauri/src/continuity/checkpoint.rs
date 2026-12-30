use super::*;
use ledger::{latest, lookup, source};

// Small, reviewed offline evidence only. No filesystem or URL resolver.
pub fn deposit(db: &Connection, bytes: &[u8]) -> Result<String> {
    require(!bytes.is_empty() && bytes.len() <= 4*1024*1024, "evidence size")?;
    let digest = hash(bytes);
    db.execute("INSERT INTO evidence VALUES(?,?) ON CONFLICT DO NOTHING", params![digest, bytes])?;
    Ok(digest)
}
pub(crate) fn bytes(db: &Connection, digest: &str) -> Result<Vec<u8>> {
    let data: Vec<u8> = db.query_row("SELECT content FROM evidence WHERE digest=?", [digest], |r|r.get(0))?;
    require(hash(&data) == digest, "artifact digest mismatch")?;
    Ok(data)
}
fn verify(db: &Connection, w: &Work) -> Result<()> {
    require(valid(&w.evidence) && valid(&w.recipient) && w.access == "offline"
         && w.output.as_ref().is_none_or(|s|hex(s, 40)) && [&w.done, &w.remaining, &w.blockers, &w.files].iter().all(|v|fields(v)), "checkpoint fields")?;
    for digest in w.artifacts.values().chain(w.tests.values()).chain(w.patch.iter()) {
        bytes(db, digest)?;
    }
    Ok(())
}
pub fn save(db: &mut Connection, b: &Binding, expected: i64, work: Work) -> Result<String> {
    save_with_permit(db,b,expected,work,None)
}
pub fn save_with_permit(db: &mut Connection, b: &Binding, expected: i64, work: Work, recovery: Option<&str>) -> Result<String> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let a = lookup(&tx, &b.dispatch)?;
    require(a["instance"] == b.instance && a["epoch"] == b.epoch && a["seq"] == b.seq && a["ownership"] != "RELEASED"
         && a["checkpoint"] == expected && a["conflict"] == 0, "checkpoint CAS")?;
    let i = settlement::owner(&tx,b)?;
    settlement::authorize(&tx,&i,recovery,settlement::Action::Checkpoint)?;
    if expected>0 {read(&tx, &b.dispatch)?;}
    verify(&tx, &work)?;
    require(i.candidate.is_none() || i.candidate == work.output, "candidate binding")?;
    let execution = a["execution"].as_str().ok_or("state")?;
    let proof_digest = a["proof"].as_str().map(|event| settlement::proof_digest(&tx,&i,event,execution)).transpose()?;
    let cp = Checkpoint {schema: 2, proof_digest, revision: expected+1, source: i, fingerprint: a["fingerprint"].as_str().ok_or("fingerprint")?.into(),
        owner_epoch: b.epoch, execution: a["execution"].as_str().ok_or("state")?.into(),
        proof: serde_json::from_value(a["proof"].clone())?, work};
    let body = encode(&cp)?;
    let digest = hash(body.as_bytes());
    tx.execute("INSERT INTO checkpoints(dispatch,revision,body,digest) VALUES(?,?,?,?)", params![b.dispatch, cp.revision, body, digest])?;
    tx.execute("INSERT INTO journal(dispatch,kind,detail) VALUES(?,'checkpoint',?)", params![b.dispatch, digest])?;
    if let Some(reference) = recovery {
        tx.execute("INSERT INTO journal(dispatch,kind,detail) VALUES(?,'recovery_checkpoint',?)",
            params![b.dispatch,encode(&(reference,&digest))?])?;
    }
    tx.execute("UPDATE attempts SET checkpoint=checkpoint+1 WHERE dispatch=?", [&b.dispatch])?;
    tx.commit()?;
    Ok(digest)
}
pub fn read(db: &Connection, d: &str) -> Result<(Checkpoint, String)> {
    let (body, digest): (String, String) = db.query_row("SELECT body,digest FROM checkpoints c JOIN attempts a USING(dispatch)
        WHERE dispatch=? AND c.revision=a.checkpoint AND a.checkpoint=(SELECT max(revision) FROM checkpoints WHERE dispatch=a.dispatch)", [d], |r|Ok((r.get(0)?, r.get(1)?)))?;
    require(hash(body.as_bytes()) == digest && scalar(db, "SELECT count(*) FROM journal WHERE dispatch=? AND kind='checkpoint' AND detail=?", params![d, digest])? == 1, "checkpoint hash")?;
    let cp: Checkpoint = serde_json::from_str(&body)?;
    let a = lookup(db, d)?;
    let i = source(db, d)?;
    require(matches!(cp.schema,1|2) && cp.revision == a["checkpoint"] && encode(&cp.source)? == encode(&i)?
         && cp.owner_epoch == a["epoch"] && cp.source.instance == a["instance"] && cp.source.task == a["task"]
         && cp.source.stage == a["stage"] && cp.source.attempt == a["attempt"] && cp.fingerprint == a["fingerprint"], "checkpoint source")?;
    if cp.schema == 2 {
        let actual = cp.proof.as_deref().map(|event| settlement::proof_digest(db,&i,event,&cp.execution)).transpose()?;
        require(cp.proof_digest == actual, "checkpoint stop digest mismatch")?;
    }
    if a["ownership"] == "RELEASED"{
        require(scalar(db, "SELECT count(*) FROM journal WHERE dispatch=? AND kind='release' AND json_extract(detail,'$[1]')=?", params![d, digest])? == 1, "release witness missing")?;
    }
    verify(db, &cp.work)?;
    Ok((cp, digest))
}

pub(super) fn dependencies(db: &Connection, id: i64) -> Result<()> {
    let mut q = db.prepare("WITH RECURSIVE deps(x) AS (SELECT dependency FROM edges WHERE task=? UNION SELECT dependency FROM edges JOIN deps ON task=x) SELECT x FROM deps")?;
    for item in q.query_map([id], |r|r.get::<_, i64>(0))?{ verified(db, item?)?; }
    Ok(())
}
pub fn complete(db: &Connection, id: i64) -> Result<()> {
    dependencies(db, id)?;
    verified(db, id)
}
fn current_goal(db: &Connection, id: i64) -> Result<()> {
    require(scalar(db, "SELECT count(*) FROM tasks t JOIN goals g ON t.goal=g.id
        WHERE t.id=? AND t.rev=g.rev AND g.state IN ('active','completed')", [id])? == 1, "goal changed or inactive")
}

fn verified(db: &Connection, id: i64) -> Result<()> {
    current_goal(db, id)?;
    let a = latest(db, id)?;
    let t = spec(db, id)?;
    require(a["execution"] == "SUCCEEDED" && a["ownership"] == "RELEASED" && a["stop"] == "STOP_CONFIRMED"
         && a["conflict"] == 0 && a["status"]["execution"] == "succeeded"
         && (!t.risk_review || a["status"]["review"] == "passed")
         && (!t.human || a["status"]["acceptance"] == "accepted")
         && a["status"]["review"] != "failed" && a["status"]["acceptance"] != "rejected", "completion gates")?;
    let d = a["dispatch"].as_str().ok_or("dispatch")?;
    let (cp, _) = read(db, d)?;
    let w = cp.work;
    require(w.remaining.is_empty() && w.blockers.is_empty() && w.output.is_some() && t.criteria.iter().all(|c|w.done.contains(c))
         && t.deliverables.iter().all(|item|w.artifacts.contains_key(item)), "delivery missing")?;
    for name in t.tests {
        let result: Value = serde_json::from_slice(&bytes(db, w.tests.get(&name).ok_or("test missing")?)?)?;
        require(result == json!({"schema": 1, "dispatch": d, "output": w.output, "test": name, "exit": 0, "artifacts": w.artifacts}), "test evidence mismatch")?;
    }
    Ok(())
}

pub enum Verdict { ReviewPassed, ReviewFailed, Accepted, Rejected }
pub fn decide(db: &mut Connection, d: &str, digest: &str, actor: &str, reference: &str, verdict: Verdict) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let a = lookup(&tx, d)?;
    let (cp, actual) = read(&tx, d)?;
    require(a["ownership"] == "RELEASED" && actual == digest && valid(reference) && valid(actor) && actor != cp.source.agent
         && latest(&tx, cp.source.task)?["dispatch"] == d, "decision binding")?;
    if matches!(verdict, Verdict::Accepted | Verdict::ReviewPassed) {
        current_goal(&tx, cp.source.task)?;
        require(a["execution"] == "SUCCEEDED" && a["stop"] == "STOP_CONFIRMED"
            && a["conflict"] == 0, "unverified execution")?;
    }
    let (axis, outcome) = match verdict {
        Verdict::ReviewPassed => ("review", "passed"), Verdict::ReviewFailed => ("review", "failed"),
        Verdict::Accepted => ("acceptance", "accepted"), Verdict::Rejected => ("acceptance", "rejected")
    };
    require(a["status"][axis] == "pending", "decision exists")?;
    tx.execute("INSERT INTO journal(dispatch,event,kind,detail) VALUES(?,?,?,?)", params![d, reference, axis, encode(&(actor, digest, outcome))?])?;
    tx.execute(&format!("UPDATE attempts SET {axis}=? WHERE dispatch=?"), params![outcome, d])?;
    tx.commit()?;
    Ok(())
}

pub(super) fn inspect(db: &Connection, id: i64, baseline: &Baseline) -> Result<Value> {
    let fixed = contract(db, id)?;
    let epoch = scalar(db, "SELECT epoch FROM tasks WHERE id=?", [id])?;
    let current: String = db.query_row("SELECT json_object('revision',g.rev,'state',g.state,'contract',json(r.contract))
        FROM tasks t JOIN goals g ON t.goal=g.id JOIN revisions r ON r.goal=g.id AND r.rev=g.rev WHERE t.id=?", [id], |r|r.get(0))?;
    let goal: Value = serde_json::from_str(&current)?;
    let mut blocks = vec![];
    if goal["state"] != "active" || goal["revision"] != fixed["revision"] {blocks.push("goal_changed_or_inactive");}
    if serde_json::to_value(baseline)? != fixed["spec"]["baseline"]{blocks.push("baseline_changed");}
    if dependencies(db, id).is_err() {blocks.push("dependencies");}
    let mut head = Value::Null;
    let mut checkpoint = Value::Null;
    if epoch>0 {
        head = latest(db, id)?;
        if head["ownership"] != "RELEASED"{blocks.push("owner_held");}
        if head["stop"] != "STOP_CONFIRMED" || head["conflict"] != 0 {blocks.push("reconciliation");}
        let d = head["dispatch"].as_str().ok_or("dispatch")?;
        match read(db, d) {
            Ok((cp, digest)) => checkpoint = json!({"schema": cp.schema, "digest": digest, "revision": cp.revision,
                "execution": cp.execution, "proof_digest": cp.proof_digest, "work": cp.work}),
            Err(_) => blocks.push("checkpoint_missing_or_invalid")
        }
    }
    // Inspection never authorizes resumption. Only claim can consume a new, bound permit.
    Ok(json!({"schema": 1, "task": id, "fixed": fixed, "current_goal": goal, "epoch": epoch, "head": head,
        "issues": strings(db, "SELECT issue FROM issue_refs WHERE task=? ORDER BY issue", id)?,
        "history": strings(db, "SELECT dispatch FROM attempts WHERE task=? ORDER BY epoch", id)?,
        "checkpoint": checkpoint, "blocks": blocks, "requires_new_permit": true, "complete": blocks.is_empty() && complete(db, id).is_ok()}))
}

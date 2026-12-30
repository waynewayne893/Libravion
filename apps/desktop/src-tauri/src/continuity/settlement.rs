//! Trusted offline host only. No IPC, Provider attestation or execution authority.
use super::*;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord, Clone, Copy)]
#[serde(rename_all="snake_case")]
pub enum Action { Evidence, Confirm, Checkpoint, Settle }

pub struct RecoveryPermit {
    pub reference: String,
    pub issuer: String,
    pub authority: String,
    pub expires: i64,
    pub actions: BTreeSet<Action>,
}

pub(super) fn owner(db: &Connection, b: &Binding) -> Result<Intent> {
    let i = ledger::source(db, &b.dispatch)?;
    let a = ledger::lookup(db, &b.dispatch)?;
    require(i.instance == b.instance && i.expected_epoch.checked_add(1) == Some(b.epoch)
        && a["task"] == i.task && a["stage"] == i.stage && a["attempt"] == i.attempt
        && a["instance"] == b.instance && a["epoch"] == b.epoch && a["seq"] == b.seq
        && a["ownership"] != "RELEASED" && a["conflict"] == 0
        && ledger::latest(db, i.task)?["dispatch"] == b.dispatch, "settlement owner mismatch")?;
    Ok(i)
}

/// Import an independently approved grant. No grant identifier can be used in both ledgers.
pub fn grant_recovery(db: &mut Connection, b: &Binding, p: &RecoveryPermit) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let i = owner(&tx,b)?;
    require(valid(&p.reference) && valid(&p.issuer) && valid(&p.authority)
        && p.issuer != i.agent && !p.actions.is_empty(), "invalid recovery authorization")?;
    tx.execute("INSERT INTO recovery_permits(ref,dispatch,instance,epoch,fingerprint,issuer,authority,actions,expires)
        VALUES(?,?,?,?,?,?,?,?,?)", params![p.reference,b.dispatch,b.instance,b.epoch,hash(encode(&i)?.as_bytes()),
        p.issuer,p.authority,encode(&p.actions)?,p.expires])?;
    tx.commit()?;
    Ok(())
}

pub fn revoke_recovery(db: &Connection, reference: &str) -> Result<()> {
    require(db.execute("UPDATE recovery_permits SET revoked=unixepoch() WHERE ref=? AND revoked IS NULL",
        [reference])? == 1, "unknown or revoked recovery permit")
}

pub(super) fn authorize(db: &Connection, i: &Intent, recovery: Option<&str>, action: Action) -> Result<()> {
    let Some(reference) = recovery else { return ledger::authorized(db,i) };
    require(scalar(db, "SELECT count(*) FROM recovery_permits p JOIN attempts a ON a.dispatch=p.dispatch
        WHERE p.ref=? AND p.dispatch=? AND p.instance=? AND p.epoch=? AND p.fingerprint=?
        AND a.instance=p.instance AND a.epoch=p.epoch AND a.fingerprint=p.fingerprint
        AND a.ownership!='RELEASED' AND a.conflict=0 AND p.revoked IS NULL
        AND p.issued<=unixepoch() AND p.expires>unixepoch()
        AND EXISTS(SELECT 1 FROM json_each(p.actions) WHERE value=json_extract(?,'$'))",
        params![reference,i.dispatch,i.instance,i.expected_epoch+1,hash(encode(i)?.as_bytes()),encode(&action)?])? == 1,
        "recovery authorization missing, expired or out of scope")
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Target {
    task: i64, stage: String, attempt: i64, dispatch: String, instance: String,
    epoch: i64, outcome: Outcome,
}

fn target(i: &Intent, outcome: Outcome) -> Target {
    Target { task:i.task, stage:i.stage.clone(), attempt:i.attempt, dispatch:i.dispatch.clone(),
        instance:i.instance.clone(), epoch:i.expected_epoch+1, outcome }
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all="snake_case")]
pub enum Scope { Instance, ProcessTree, Jobs, ChildAgents, RemoteRuns, OtherWriters, Reconciliation }

const SCOPES: [Scope;7] = [Scope::Instance, Scope::ProcessTree, Scope::Jobs, Scope::ChildAgents,
    Scope::RemoteRuns, Scope::OtherWriters, Scope::Reconciliation];

/// Content-addressed offline assertions. The host must independently review the
/// supporting bytes. There is deliberately no conversion to a live proof.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Fact {
    schema: u8, origin: String, target: Target, scope: Scope, confirmed: bool, attachment: String,
}

// The host supplies a structured byte record already scoped to this execution.
// Reusing another instance's bytes under a newly generated wrapper must fail.
fn validate_attachment(bytes: &[u8], t: &Target, scope: Scope) -> Result<()> {
    let value: Value = serde_json::from_slice(bytes)?;
    let witness = value["witness"].as_str().ok_or("missing offline witness")?;
    require(valid(witness) && value == json!({
        "schema":1, "origin":"offline", "target":t, "scope":scope,
        "result": (if scope == Scope::Reconciliation {"matched"} else {"stopped"}),
        "witness":witness
    }), "unbound offline witness")
}

pub fn deposit_fact(db: &mut Connection, b: &Binding, recovery: Option<&str>, outcome: Outcome,
                    scope: Scope, reviewed_bytes: &[u8]) -> Result<String> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let i = owner(&tx,b)?;
    authorize(&tx,&i,recovery,Action::Evidence)?;
    validate_attachment(reviewed_bytes,&target(&i,outcome),scope)?;
    let fact = Fact { schema:1, origin:"offline".into(), target:target(&i,outcome), scope,
        confirmed:true, attachment:checkpoint::deposit(&tx,reviewed_bytes)? };
    let reference = checkpoint::deposit(&tx,encode(&fact)?.as_bytes())?;
    checkpoint::bytes(&tx,&reference)?;
    checkpoint::bytes(&tx,&fact.attachment)?;
    tx.execute("INSERT INTO journal(dispatch,kind,detail) VALUES(?,'offline_fact',?)",
        params![b.dispatch,encode(&(&reference,recovery.unwrap_or(&i.permit)))?])?;
    tx.commit()?;
    Ok(reference)
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    schema: u8, event: String, target: Target, binding: Binding, facts: StopProof,
}

fn validate(db: &Connection, i: &Intent, record: &Record) -> Result<()> {
    let t = &record.target;
    let b = &record.binding;
    require(record.schema==1 && encode(t)? == encode(&target(i,t.outcome))?
        && b.dispatch==i.dispatch && b.instance==i.instance && b.epoch==t.epoch && b.seq>=0,
        "proof identity mismatch")?;
    let p = &record.facts;
    for (scope,reference) in SCOPES.into_iter().zip([&p.instance_ref,&p.process_tree,&p.jobs,&p.child_agents,
                                      &p.remote_runs,&p.other_writers,&p.reconciliation]) {
        require(hex(reference,64), "fact reference")?;
        let raw = checkpoint::bytes(db,reference)?;
        let f: Fact = serde_json::from_slice(&raw)?;
        require(f.schema==1 && f.origin=="offline" && f.confirmed && f.scope==scope
            && encode(&f.target)?==encode(t)? && hex(&f.attachment,64)
            && scalar(db,"SELECT count(*) FROM journal WHERE dispatch=? AND kind='offline_fact'
                AND json_extract(detail,'$[0]')=?",params![i.dispatch,reference])?>0, "unverified stop scope")?;
        validate_attachment(&checkpoint::bytes(db,&f.attachment)?,t,scope)?;
    }
    let detail = encode(&(b,Observation::Reconciled(t.outcome,p.clone())))?;
    require(scalar(db,"SELECT count(*) FROM journal WHERE dispatch=? AND event=? AND kind='observation' AND detail=?",
        params![b.dispatch,record.event,detail])?==1, "stop journal mismatch")
}

pub(super) fn record(db: &Connection, i: &Intent, b: &Binding, event: &str, outcome: Outcome, facts: StopProof) -> Result<bool> {
    let r = Record { schema:1, event:event.into(), target:target(i,outcome), binding:b.clone(), facts };
    if let Err(error) = validate(db,i,&r) {
        if let Some(sql) = error.downcast_ref::<rusqlite::Error>() {
            if !matches!(sql,rusqlite::Error::QueryReturnedNoRows) { return Err(error); }
        }
        return Ok(false)
    }
    let body = encode(&r)?;
    db.execute("INSERT INTO stop_records(event,dispatch,body,digest) VALUES(?,?,?,?)",
        params![event,i.dispatch,body,hash(body.as_bytes())])?;
    Ok(true)
}

pub(super) fn proof_digest(db: &Connection, i: &Intent, event: &str, execution: &str) -> Result<String> {
    let (body,digest): (String,String) = db.query_row(
        "SELECT body,digest FROM stop_records WHERE event=? AND dispatch=?",params![event,i.dispatch],
        |r|Ok((r.get(0)?,r.get(1)?)))?;
    let record: Record = serde_json::from_str(&body)?;
    require(record.event==event && encode(&record)?==body && hash(body.as_bytes())==digest
        && json!(record.target.outcome)==execution, "stop digest or outcome mismatch")?;
    validate(db,i,&record)?;
    Ok(digest)
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReleaseDecision {
    pub reference: String,
    pub actor: String,
    pub permit: String,
    pub binding: Binding,
    pub revision: i64,
    pub checkpoint_digest: String,
    pub proof_digest: String,
}

fn check(db: &Connection, d: &ReleaseDecision) -> Result<()> {
    let b = &d.binding;
    let i = owner(db,b)?;
    let a = ledger::lookup(db,&b.dispatch)?;
    require(valid(&d.reference) && valid(&d.actor) && d.actor!=i.agent && a["ownership"]=="RELEASE_PENDING"
        && a["stop"]=="STOP_CONFIRMED" && a["proof"].is_string(), "release blocked")?;
    let (cp,digest) = checkpoint::read(db,&b.dispatch)?;
    require(cp.schema==2 && cp.revision==d.revision && digest==d.checkpoint_digest
        && cp.proof_digest.as_ref()==Some(&d.proof_digest) && a["execution"]==cp.execution
        && a["proof"]==json!(cp.proof), "reviewed checkpoint changed")?;
    let recovery = (d.permit!=i.permit).then_some(d.permit.as_str());
    authorize(db,&i,recovery,Action::Settle)
}

/// Import the exact reviewed values, never derive them at release time.
pub fn approve_release(db: &mut Connection, decision: &ReleaseDecision) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    check(&tx,decision)?;
    let body = encode(decision)?;
    tx.execute("INSERT INTO release_decisions(ref,dispatch,body,digest) VALUES(?,?,?,?)",
        params![decision.reference,decision.binding.dispatch,body,hash(body.as_bytes())])?;
    tx.commit()?;
    Ok(())
}

pub(super) fn reviewed(db: &Connection, b: &Binding, reference: &str) -> Result<String> {
    let (body,digest): (String,String) = db.query_row(
        "SELECT d.body,d.digest FROM release_decisions d JOIN attempts a USING(dispatch)
         JOIN checkpoints c ON c.dispatch=a.dispatch AND c.revision=a.checkpoint
         JOIN stop_records s ON s.dispatch=a.dispatch AND s.event=a.proof
         WHERE d.ref=? AND d.dispatch=? AND json_extract(d.body,'$.revision')=c.revision
         AND json_extract(d.body,'$.checkpoint_digest')=c.digest
         AND json_extract(d.body,'$.proof_digest')=s.digest
         AND json_extract(c.body,'$.proof_digest')=s.digest",params![reference,b.dispatch],
        |r|Ok((r.get(0)?,r.get(1)?)))?;
    let d: ReleaseDecision = serde_json::from_str(&body)?;
    require(hash(body.as_bytes())==digest && d.reference==reference && encode(&d.binding)?==encode(b)?,
        "release decision mismatch")?;
    check(db,&d)?;
    Ok(d.checkpoint_digest)
}

#[cfg(test)]
pub(crate) fn fixture_proof(db: &mut Connection, b: &Binding, recovery: Option<&str>, outcome: Outcome) -> Result<StopProof> {
    let t = target(&owner(db,b)?,outcome);
    let mut fact = |scope: Scope| -> Result<String> {
        let raw = serde_json::to_vec(&json!({"schema":1,"origin":"offline","target":t,"scope":scope,
            "result": (if scope==Scope::Reconciliation {"matched"} else {"stopped"}), "witness":"synthetic"}))?;
        deposit_fact(db,b,recovery,outcome,scope,&raw)
    };
    Ok(StopProof {
        instance_ref:fact(Scope::Instance)?, process_tree:fact(Scope::ProcessTree)?,
        jobs:fact(Scope::Jobs)?, child_agents:fact(Scope::ChildAgents)?,
        remote_runs:fact(Scope::RemoteRuns)?, other_writers:fact(Scope::OtherWriters)?,
        reconciliation:fact(Scope::Reconciliation)?,
    })
}

#[cfg(test)]
pub(crate) fn fixture_approval(db: &mut Connection, b: &Binding, reference: &str, recovery: Option<&str>) -> Result<()> {
    let (cp,digest) = checkpoint::read(db,&b.dispatch)?;
    approve_release(db,&ReleaseDecision {
        reference:reference.into(), actor:"reviewed-offline".into(),
        permit:recovery.unwrap_or(&cp.source.permit).to_owned(), binding:b.clone(),
        revision:cp.revision,checkpoint_digest:digest,proof_digest:cp.proof_digest.ok_or("no proof")?,
    })
}

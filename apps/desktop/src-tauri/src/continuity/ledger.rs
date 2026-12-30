//! Trusted offline adapters only. None of these evidence inputs is an IPC command.
use super::*;
use rusqlite::OptionalExtension;

pub fn bind_issue(db: &Connection, task: i64, issue: &str) -> Result<()> {
    let (repo, num) = issue.split_once('#').ok_or("issue")?;
    let (owner, name) = repo.split_once('/').ok_or("repository")?;
    require(key(&owner.to_ascii_lowercase()) && key(&name.to_ascii_lowercase()) &&
        num.parse::<u64>().is_ok_and(|n|n>0 && n.to_string() == num), "invalid issue")?;
    db.execute("INSERT INTO issue_refs VALUES(?,?)", params![issue, task])?;
    Ok(())
}
pub fn contract_digest(db: &Connection, task: i64) -> Result<String> {
    Ok(hash(encode(&contract(db, task)?)?.as_bytes()))
}
pub fn register(db: &Connection, i: &Intent, approver: &str, expires: i64) -> Result<()> {
    require(valid(approver) && approver != i.agent && valid(&i.permit) && i.contract_digest == contract_digest(db, i.task)?, "authorization binding")?;
    db.execute("INSERT INTO permits(ref,binding,approver,expires) VALUES(?,?,?,?)", params![i.permit, encode(i)?, approver, expires])?;
    Ok(())
}
pub fn revoke(db: &Connection, permit: &str) -> Result<()> {
    require(db.execute("UPDATE permits SET revoked=unixepoch() WHERE ref=? AND revoked IS NULL", [permit])? == 1, "permit not current")
}
pub(super) fn authorized(db: &Connection, i: &Intent) -> Result<()> {
    require(scalar(db, "SELECT count(*) FROM permits WHERE ref=? AND binding=? AND revoked IS NULL
        AND issued<=unixepoch() AND expires>unixepoch()", params![i.permit, encode(i)?])? == 1, "authorization missing, mismatched or expired")
}

fn check_binding(tx: &Connection, i: &Intent, observed: &Baseline) -> Result<Task> {
    let t = spec(tx, i.task)?;
    require(key(&i.stage) && valid(&i.agent) && valid(&i.runtime) && valid(&i.dispatch) && valid(&i.instance)
         && hex(&i.params_digest, 64) && i.candidate.as_ref().is_none_or(|s|hex(s, 40))
         && encode(&i.baseline)? == encode(&t.baseline)? && encode(observed)? == encode(&t.baseline)? && contract_digest(tx, i.task)? == i.contract_digest, "binding mismatch")?;
    Ok(t)
}

/// Side-effect free. Preview and actual claim share the same Core gates.
pub(crate) fn preflight(tx: &Connection, i: &Intent, resource: &Resource, observed: &Baseline) -> Result<()> {
    let t = check_binding(tx, i, observed)?;
    require(scalar(tx, "SELECT count(*) FROM attempts WHERE dispatch=? OR instance=? OR permit=?",
        params![i.dispatch,i.instance,i.permit])? == 0, "execution already recorded")?;
    authorized(tx, i)?;
    require(resource.agent == i.agent && resource.evaluate(&t).eligibility == Availability::Available, "ineligible")?;
    require(scalar(tx, "SELECT count(*) FROM tasks t JOIN goals g ON t.goal=g.id
        WHERE t.id=? AND t.epoch=? AND g.state='active' AND t.rev=g.rev", params![i.task, i.expected_epoch])? == 1, "stale ownership or goal")?;
    require(scalar(tx, "SELECT coalesce(max(attempt),0)+1 FROM attempts WHERE task=? AND stage=?", params![i.task, i.stage])? == i.attempt, "attempt sequence")?;
    checkpoint::dependencies(tx, i.task).map_err(|e|format!("dependencies: {e}"))?;
    if i.expected_epoch>0 {
        let old = latest(tx, i.task)?;
        require(old["ownership"] == "RELEASED" && old["conflict"] == 0 && old["stop"] == "STOP_CONFIRMED" && old["decision"].is_string(), "old ownership unresolved")?;
        let (cp, digest) = checkpoint::read(tx, old["dispatch"].as_str().ok_or("dispatch")?)?;
        require(cp.work.recipient == i.agent && i.resume_digest.as_ref() == Some(&digest) && cp.proof.is_some()
             && cp.schema == 2 && cp.proof_digest.is_some()
             && old["proof"] == json!(cp.proof) && old["execution"] == cp.execution, "handoff mismatch")?;
    }else {require(i.resume_digest.is_none(), "unexpected resume")?;}
    authorized(tx, i)?;
    Ok(())
}

pub fn claim(db: &mut Connection, i: &Intent, resource: &Resource, observed: &Baseline) -> Result<Binding> {
    claim_inner(db, i, resource, observed, None)
}

pub(crate) fn claim_inner(db: &mut Connection, i: &Intent, resource: &Resource, observed: &Baseline,
    planner: Option<&crate::agent_adapter::governance::Planner>) -> Result<Binding> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let intent = encode(i)?;
    let fp = hash(intent.as_bytes());
    if let Some(existing) = tx.query_row("SELECT fingerprint FROM attempts WHERE dispatch=?", [&i.dispatch], |r|r.get::<_, String>(0)).optional()?{
        check_binding(&tx, i, observed)?;
        if existing != fp {
            tx.execute("INSERT INTO journal(dispatch,kind,detail) VALUES(?,'binding_conflict',?)", params![i.dispatch, fp])?;
            tx.execute("UPDATE attempts SET conflict=1,progress='blocked',seq=seq+1 WHERE dispatch=? AND ownership!='RELEASED'", [&i.dispatch])?;
            tx.commit()?;
        }
        return Err("dispatch already recorded, reconcile only".into())
    }
    preflight(&tx, i, resource, observed)?;
    crate::agent_adapter::governance::bind(&tx, i, &fp, planner)?;
    authorized(&tx, i)?;
    require(tx.execute("UPDATE tasks SET epoch=epoch+1 WHERE id=? AND epoch=?", params![i.task, i.expected_epoch])? == 1, "lost CAS")?;
    let epoch = i.expected_epoch+1;
    tx.execute("INSERT INTO attempts(dispatch,task,epoch,stage,attempt,instance,permit,intent,fingerprint) VALUES(?,?,?,?,?,?,?,?,?)",
        params![i.dispatch, i.task, epoch, i.stage, i.attempt, i.instance, i.permit, intent, fp])?;
    tx.execute("INSERT INTO journal(dispatch,kind,detail) VALUES(?,'intent',?)", params![i.dispatch, fp])?;
    tx.commit()?;
    Ok(Binding {dispatch: i.dispatch.clone(), instance: i.instance.clone(), epoch, seq: 0})
}
pub fn lookup(db: &Connection, d: &str) -> Result<Value> {
    let s: String = db.query_row("SELECT json_object('schema',1,'dispatch',dispatch,'task',task,'stage',stage,'attempt',attempt,
        'instance',instance,'epoch',epoch,'seq',seq,'execution',execution,'ownership',ownership,'stop',stop,'pause',pause,
        'proof',proof,'decision',decision,'conflict',conflict,'checkpoint',checkpoint,'fingerprint',fingerprint,
        'agent',json_extract(intent,'$.agent'),'runtime',json_extract(intent,'$.runtime'),
        'status',json_object('execution',progress,'review',review,'acceptance',acceptance))
        FROM attempts WHERE dispatch=?", [d], |r|r.get(0))?;
    Ok(serde_json::from_str(&s)?)
}
pub(super) fn latest(db: &Connection, id: i64) -> Result<Value> {
    let d: String = db.query_row("SELECT dispatch FROM attempts JOIN tasks ON tasks.id=task AND tasks.epoch=attempts.epoch WHERE task=?", [id], |r|r.get(0))?;
    lookup(db, &d)
}
pub(super) fn source(db: &Connection, d: &str) -> Result<Intent> {
    let (raw, fp): (String, String) = db.query_row("SELECT intent,fingerprint FROM attempts WHERE dispatch=?", [d], |r|Ok((r.get(0)?, r.get(1)?)))?;
    let i: Intent = serde_json::from_str(&raw)?;
    require(i.dispatch == d && hash(raw.as_bytes()) == fp && i.contract_digest == contract_digest(db, i.task)?, "source integrity")?;
    Ok(i)
}

/// Read-only bridge for sibling modules that need the already-verified source
/// binding of a Dispatch. It never grants ownership or mutates continuity.
pub(crate) fn intent_for_dispatch(db: &Connection, d: &str) -> Result<Intent> {
    source(db, d)
}
fn freeze(db: &Connection, d: &str) -> Result<()> {
    db.execute("UPDATE attempts SET conflict=1,stop='STOP_UNKNOWN',progress='blocked',seq=seq+1
        WHERE dispatch=? AND ownership!='RELEASED'", [d])?;
    Ok(())
}

// A delayed message for the current instance cannot retract a proven terminal.
// A contradictory observation must fence release until manual reconciliation.
fn contradicts(a: &Value, o: &Observation) -> bool {
    use Observation::*;
    match o {
        Terminal(result)|Reconciled(result, _) => {
            matches!(a["execution"].as_str(), Some("SUCCEEDED"|"FAILED"|"CANCELLED"))
                 && a["execution"] != json!(result)
        },
        Started => a["ownership"] == "RELEASE_PENDING",
        Unknown|RuntimeExit => !a["proof"].is_null(),
        _ => false
    }
}

fn matches_owner(a: &Value, b: &Binding) -> bool {
    a["instance"] == b.instance && a["epoch"] == b.epoch && a["seq"] == b.seq && a["ownership"] != "RELEASED"
}
pub fn observe(db: &mut Connection, b: &Binding, event: &str, o: Observation) -> Result<()> {
    observe_inner(db,b,event,o,None)
}

/// Recovery is deliberately typed to accept only a terminal reconciliation.
pub fn recover_stop(db: &mut Connection, b: &Binding, event: &str, outcome: Outcome,
                    proof: StopProof, permit: &str) -> Result<()> {
    observe_inner(db,b,event,Observation::Reconciled(outcome,proof),Some(permit))
}

fn observe_inner(db: &mut Connection, b: &Binding, event: &str, o: Observation, recovery: Option<&str>) -> Result<()> {
    use Observation::*;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let a = lookup(&tx, &b.dispatch)?;
    let current = matches_owner(&a, b);
    require(valid(event), "event")?;
    if recovery.is_some() {
        let i = settlement::owner(&tx,b)?;
        settlement::authorize(&tx,&i,recovery,settlement::Action::Confirm)?;
    }
    let detail = encode(&(b, &o))?;
    let prior: Option<String> = tx.query_row("SELECT detail FROM journal WHERE event=?", [event], |r|r.get(0)).optional()?;
    if let Some(original) = prior {
        if original != detail && a["instance"] == b.instance && a["epoch"] == b.epoch && a["ownership"] != "RELEASED"{
            tx.execute("INSERT INTO journal(dispatch,kind,detail) VALUES(?,'event_conflict',?)", params![b.dispatch, detail])?;
            freeze(&tx, &b.dispatch)?;
            tx.commit()?;
        }
        return Err("duplicate or conflicting event".into())
    }
    tx.execute("INSERT INTO journal(dispatch,event,kind,detail) VALUES(?,?,?,?)", params![b.dispatch, event, if current {"observation"}else {"late"}, detail])?;
    let limit = match &o {
        Exhausted => Some(LimitScope::Unknown),
        Limited(scope) => Some(*scope),
        _ => None,
    };
    // A late matching exhaustion may tighten a fence, never restore quota or change ownership.
    if let Some(scope) = limit {
        if a["instance"] == b.instance && a["epoch"] == b.epoch {
            crate::agent_adapter::governance::invalidate(&tx,&b.dispatch,scope,"exhausted")?;
        }
    }
    if !current {
        if a["instance"] == b.instance && a["epoch"] == b.epoch && contradicts(&a, &o) {
            freeze(&tx, &b.dispatch)?;
        }
        tx.commit()?;
        return Err("stale event archived".into())
    }
    let exec = a["execution"].as_str().ok_or("state")?;
    let terminal = matches!(exec, "SUCCEEDED"|"FAILED"|"CANCELLED");
    let d = &b.dispatch;
    if terminal && matches!(o, Started) {
        freeze(&tx, d)?;
        tx.commit()?;
        return Err("start after terminal".into())
    }
    match o {
        Terminal(result)|Reconciled(result, _) => {
            let next = serde_json::to_value(result)?;
            let next = next.as_str().ok_or("result")?;
            if terminal && next != exec {
                freeze(&tx, d)?;
                tx.commit()?;
                return Err("conflicting terminal evidence".into())
            }
            require(a["proof"].is_null(), "already reconciled")?;
            let proof = if let Reconciled(_, p) = o {
                let i = settlement::owner(&tx,b)?;
                settlement::authorize(&tx,&i,recovery,settlement::Action::Confirm)?;
                if !settlement::record(&tx,&i,b,event,result,p)? {
                    tx.execute("UPDATE attempts SET stop='STOP_UNKNOWN',proof=NULL,progress='blocked',seq=seq+1 WHERE dispatch=?", [d])?;
                    tx.commit()?;
                    return Err("incomplete stop proof".into())
                }
                if let Some(reference) = recovery {
                    tx.execute("INSERT INTO journal(dispatch,kind,detail) VALUES(?,'recovery_stop',?)",
                        params![d,encode(&(event,reference))?])?;
                }
                Some(event)
            }else {None};
            tx.execute("UPDATE attempts SET execution=?1,progress=lower(?1),pause=NULL,proof=?2,
                stop=CASE WHEN ?2 IS NULL THEN 'STOP_UNKNOWN' ELSE 'STOP_CONFIRMED' END,
                ownership='RELEASE_PENDING',seq=seq+1 WHERE dispatch=?3", params![next, proof, d])?;
        }
        Started => {
            require(exec == "NOT_STARTED" && a["conflict"] == 0, "no replay")?;
            let i = source(&tx, d)?;
            authorized(&tx, &i)?;
            require(scalar(&tx, "SELECT count(*) FROM tasks t JOIN goals g ON t.goal=g.id WHERE t.id=? AND g.state='active' AND g.rev=t.rev", [i.task])? == 1, "goal frozen")?;
            tx.execute("UPDATE attempts SET execution='RUNNING',progress='running',seq=seq+1 WHERE dispatch=?", [d])?;
        }
        Pause|Exhausted|Limited(_) => {
            if limit.is_some() && (exec != "RUNNING" || !a["pause"].is_null()) {
                tx.commit()?;
                return Ok(());
            }
            require(exec == "RUNNING" && a["pause"].is_null(), "not running")?;
            tx.execute("UPDATE attempts SET progress='blocked',pause=?,seq=seq+1 WHERE dispatch=?", params![if matches!(o, Pause) {"manual"}else {"quota"}, d])?;
        }
        Unknown|RuntimeExit|LocalStop => {
            tx.execute("UPDATE attempts SET execution=CASE WHEN ? THEN execution ELSE 'UNKNOWN' END,
                stop='STOP_UNKNOWN',proof=NULL,progress='blocked',seq=seq+1 WHERE dispatch=?", params![terminal, d])?;
        }
    }
    tx.commit()?;
    Ok(())
}

pub fn release(db: &mut Connection, b: &Binding, decision: &str) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let digest = settlement::reviewed(&tx,b,decision)?;
    require(tx.execute("UPDATE attempts SET ownership='RELEASED',decision=?,seq=seq+1
        WHERE dispatch=? AND instance=? AND epoch=? AND seq=? AND ownership='RELEASE_PENDING'",
        params![decision,b.dispatch,b.instance,b.epoch,b.seq])? == 1, "release CAS")?;
    crate::agent_adapter::governance::settle(&tx,b,decision)?;
    tx.execute("INSERT INTO journal(dispatch,kind,detail) VALUES(?,'release',?)", params![b.dispatch, encode(&(decision, digest))?])?;
    tx.commit()?;
    Ok(())
}

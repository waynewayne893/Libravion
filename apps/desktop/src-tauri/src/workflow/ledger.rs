//! A revision contains the current snapshot and all events created by that
//! transition. Callers hold a single transaction through admission/settlement.
use super::{
    model::*,
    validation::{links, structure, text},
};
use crate::Result;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

pub(super) const STALE: &str = "工作流或项目已变更，请重新读取并核对。";
const INVALID: &str = "工作流记录不一致，已禁用操作。请保留数据并检查备份。";

pub(super) fn selected(db: &Connection, project: i64) -> Result<()> {
    if !(1..=9_007_199_254_740_991).contains(&project) || !db.query_row(
      "SELECT EXISTS(SELECT 1 FROM selection s JOIN projects p ON p.id=s.project WHERE s.id=1 AND p.id=?)",
      [project],|r|r.get::<_,bool>(0))? {return Err(STALE.into())}
    Ok(())
}

// Used only around pure row reads/decoders. Invalid application data stays
// on disk and cannot authorize an operation. Statement, transaction and I/O
// errors must still abort the outer transaction.
pub(super) fn readable<T>(record: Result<T>) -> Result<Option<T>> {
    match record {
        Ok(value) => Ok(Some(value)),
        Err(error) => match error.downcast_ref::<rusqlite::Error>() {
            Some(rusqlite::Error::FromSqlConversionFailure(..)
                | rusqlite::Error::InvalidColumnType(..)
                | rusqlite::Error::IntegralValueOutOfRange(..)) => Ok(None),
            Some(_) => Err(error),
            None if error.is::<std::io::Error>() => Err(error),
            None => Ok(None),
        },
    }
}

pub(super) fn list(db: &Connection, project: i64) -> Result<Value> {
    let mut q = db.prepare(
        "SELECT id,revision,updated FROM workflows WHERE project=? ORDER BY updated DESC,id DESC",
    )?;
    let rows = q.query_map([project], |r| {
        Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?))
    })?;
    let mut out = vec![];
    for row in rows {
        let (id, revision, updated) = row?;
        out.push(match readable(Flow::load(db, project, id))? {
            Some(f) => json!({"id":id,"projectId":project,"revision":revision,
                "name":f.data.definition.name,"state":f.state,"updatedAt":updated}),
            None => json!({"id":id,"projectId":project,"revision":revision,
                "name":"记录无法核对","state":"unknown","unavailable":true,"updatedAt":0}),
        });
    }
    Ok(Value::Array(out))
}

impl Flow {
    pub(super) fn load(db: &Connection, project: i64, id: i64) -> Result<Self> {
        // Reuse only compiled SQL on this connection. Each list/read must
        // bind the current owner and recheck all ledger rows in its transaction.
        let (name, revision, updated, state, snapshot): (String,i64,i64,String,String) = db
            .prepare_cached("SELECT name,revision,updated,state,snapshot FROM workflows WHERE project=? AND id=?")?
            .query_row(params![project, id], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?)))
            .optional()?.ok_or(STALE)?;
        let state: Status = serde_json::from_value(Value::String(state))?;
        let data: Snapshot = serde_json::from_str(&snapshot)?;
        structure(&data.definition)?;
        let (attempts, outstanding): (i64, i64) = db
            .prepare_cached("SELECT count(*),count(*) FILTER(WHERE settled IS NULL) FROM workflow_attempts WHERE flow=?")?
            .query_row([id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        if !(0..=9_007_199_254_740_991).contains(&updated)
            || revision >= 9_007_199_254_740_991
            || data
                .expires_at
                .is_some_and(|at| !(0..=9_007_199_254_740_991).contains(&at))
            || name != data.definition.name
            || data.definition.nodes.len() != data.nodes.len()
            || (state == Status::Draft) != data.expires_at.is_none()
            || data.stop_requested != matches!(state, Status::Stopped | Status::Stopping)
            || data.used_agent_turns > data.definition.policy.max_agent_turns
            || i64::from(data.used_agent_turns) != attempts
        {
            return Err(INVALID.into());
        }
        super::routing::recorded(&data.definition, &super::routing::history(db, id)?)?;
        let mut unsettled = 0;
        for (spec, node) in data.definition.nodes.iter().zip(&data.nodes) {
            if node.id != spec.id
                || node.attempt > data.definition.policy.max_retries + 1
                || node.request_id.is_some() != node.session_id.is_some()
            {
                return Err(INVALID.into());
            }
            text(&node.result, 4000, true)?;
            text(&node.detail, 512, true)?;
            links(&node.evidence)?;
            if node.state.unsettled() {
                unsettled += 1;
                if spec.kind != Kind::Agent || spec.agent.is_none() || !db.prepare_cached(
                    "SELECT EXISTS(SELECT 1 FROM workflow_attempts WHERE flow=? AND project=? AND node=? AND attempt=?
                     AND request=? AND session=? AND agent=? AND outcome=? AND settled IS NULL)")?
                    .query_row(params![id,project,node.id,node.attempt,node.request_id,node.session_id,
                        serde_json::to_value(spec.agent)?.as_str(),serde_json::to_value(node.state)?.as_str()],
                    |r|r.get::<_,bool>(0))? {
                    return Err(INVALID.into())
                }
            }
        }
        if unsettled != outstanding {
            return Err(INVALID.into());
        }
        let mut flow = Self {
            project,
            id,
            revision,
            updated,
            state,
            data,
            changes: vec![],
        };
        flow.verify_history(db)?;
        Ok(flow)
    }
    pub(super) fn current(db: &Connection, project: i64, key: Ref, now: i64) -> Result<Self> {
        let flow = Self::load(db, project, key.id)?;
        // A decision invalidated while loading is a different projection,
        // even before Read persists the stop. Do not acknowledge a mutation
        // issued against the previously displayed revision.
        if flow.revision != key.revision || flow.updated > now || !flow.changes.is_empty() {
            return Err(STALE.into());
        }
        Ok(flow)
    }
    pub(super) fn save(&mut self, db: &Connection, now: i64) -> Result<()> {
        if self.changes.is_empty() {
            return Ok(());
        }
        let state = serde_json::to_value(self.state)?;
        let snapshot = serde_json::to_string(&self.data)?;
        let ts = now.max(self.updated);
        if self.id == 0 {
            db.execute(
                "INSERT INTO workflows(project,revision,name,updated,state,snapshot)
                VALUES (?,1,?,?,?,?)",
                params![
                    self.project,
                    self.data.definition.name,
                    ts,
                    state.as_str(),
                    snapshot
                ],
            )?;
            self.id = db.last_insert_rowid();
        } else {
            if db.execute(
                "UPDATE workflows SET name=?,updated=?,state=?,snapshot=?,revision=revision+1
                WHERE id=? AND project=? AND revision=?",
                params![
                    self.data.definition.name,
                    ts,
                    state.as_str(),
                    snapshot,
                    self.id,
                    self.project,
                    self.revision
                ],
            )? != 1
            {
                return Err(STALE.into());
            }
            db.execute("DELETE FROM workflow_previews WHERE flow=?", [self.id])?;
        }
        self.revision += 1;
        self.updated = ts;
        let mut seq: i64 = db.query_row(
            "SELECT coalesce(max(seq),0) FROM workflow_events WHERE flow=?",
            [self.id],
            |r| r.get(0),
        )?;
        for mut event in self.changes.drain(..) {
            seq = seq.checked_add(1).ok_or(INVALID)?;
            event.time = ts;
            event.seq = seq;
            db.execute(
                "INSERT INTO workflow_events(flow,seq,revision,event) VALUES(?,?,?,?)",
                params![self.id, seq, self.revision, serde_json::to_string(&event)?],
            )?;
        }
        Ok(())
    }
    // Only a matching decision on this exact attempt belongs on the node.
    // Superseded decisions stay in history, including after a retry. Do not
    // guess a legacy rejection reason from free-form status text.
    pub(super) fn decision(&self, db: &Connection, i: usize) -> Result<Option<Value>> {
        let n = &self.data.nodes[i];
        let spec = &self.data.definition.nodes[i];
        let kind = match (spec.kind, n.state) {
            (Kind::Agent, State::Submitted) | (Kind::Approval, State::Waiting) => "pending",
            (Kind::Agent, State::Done) => "accepted",
            (Kind::Approval, State::Done) => "approved",
            (Kind::Agent | Kind::Approval, State::Failed) => {
                let raw: Option<String> = db.prepare_cached(
                    "SELECT event FROM workflow_events WHERE flow=? AND revision<=?
                     AND json_extract(event,'$.nodeId')=? AND json_extract(event,'$.attempt')=?
                     AND json_extract(event,'$.state')='failed'
                     AND json_extract(event,'$.label') IN (?,?,'人工驳回') ORDER BY seq DESC LIMIT 1",
                )?.query_row(params![self.id, self.revision, n.id, n.attempt,
                    super::dependencies::DECLINED, super::dependencies::REVOKED],
                    |r| r.get(0)).optional()?;
                let Some(raw) = raw else { return Ok(None) };
                let e: Event = serde_json::from_str(&raw)?;
                if e.agent != spec.agent || e.request_id != n.request_id
                    || e.session_id != n.session_id || e.time > self.updated
                {
                    return Ok(None);
                }
                let (kind, reason) = if e.label == super::dependencies::REVOKED {
                    ("revoked", &e.result)
                } else if let Some(ref value) = e.rejection_reason {
                    ("rejected", value)
                } else if spec.kind == Kind::Approval && e.label == "人工驳回" {
                    ("rejected", &e.result)
                } else {
                    return Ok(None);
                };
                let agent_rejection = spec.kind == Kind::Agent && kind == "rejected";
                if reason != if agent_rejection { &n.detail } else { &n.result } {
                    return Ok(None);
                }
                text(reason, if agent_rejection || kind == "revoked" { 512 } else { 4000 }, false)?;
                return Ok(Some(json!({"kind":kind, "reason":reason})));
            }
            _ => return Ok(None),
        };
        Ok(Some(json!({"kind":kind})))
    }

    pub(super) fn view(&self, db: &Connection) -> Result<Value> {
        let mut out = serde_json::to_value(&self.data)?;
        let fields = out.as_object_mut().ok_or(INVALID)?;
        fields.remove("stopRequested");
        let closed = super::interlock::open(db).is_err();
        fields.insert("suspended".into(), json!(closed));
        let mut controls = self.controls();
        if closed {
            controls.retain(|c| !matches!(c, Control::Start | Control::Resume));
        }
        fields.extend([
            ("id".into(), json!(self.id)),
            ("revision".into(), json!(self.revision)),
            ("state".into(), json!(self.state)),
            ("updatedAt".into(), json!(self.updated)),
            ("projectId".into(), json!(self.project)),
            ("name".into(), json!(self.data.definition.name)),
            ("controls".into(), json!(controls)),
        ]);
        // A damaged policy must still allow users to stop or reconcile a run.
        // Fail closed for new dispatch only.
        let budget_closed = match super::budget::read(db, self.project) {
            Ok(budget) => {
                if budget.configured() {
                    fields.insert("projectBudget".into(), serde_json::to_value(&budget)?);
                }
                budget.blocked.is_some()
            }
            Err(_) => {
                fields.insert("budgetUnavailable".into(), json!(true));
                true
            }
        };
        let observations = self.executions(db);
        if observations.is_err() {
            fields.insert("executionUnavailable".into(), json!(true));
        }
        let history = super::routing::history(db, self.id)?;
        // Route statistics require project-wide history. Only build them
        // for views that offer assignment and only once per view.
        let mut catalog = None;
        for (i, n) in out["nodes"]
            .as_array_mut()
            .ok_or(INVALID)?
            .iter_mut()
            .enumerate()
        {
            if let Some(decision) = self.decision(db, i)? {
                n["decision"] = decision;
            }
            let mut allowed = self.allowed(i);
            if closed || observations.is_err() {
                allowed.retain(|a| !matches!(a, Action::Dispatch | Action::Accept));
            }
            if budget_closed {
                allowed.retain(|a| !matches!(a, Action::Dispatch));
            }
            if allowed.contains(&Action::Assign) {
                let routes = match &catalog {
                    Some(rows) => rows,
                    None => catalog.insert(super::routing::catalog(db, self.project)?),
                };
                n["routes"] = json!(self.candidates(i, &history, routes));
            }
            if allowed.contains(&Action::Rework) {
                n["rework"] = json!(self.rework_options(i));
            }
            if !closed && allowed.contains(&Action::Approve) {
                if let Some(options) = self.follow_up_options(i, &history) {
                    n["followUp"] = options;
                }
            }
            if !closed && self.may_propose(i) {
                n["proposals"] = json!(self.proposals(i));
            }
            if self.data.nodes[i].state == State::Unknown {
                let request = self.data.nodes[i].request_id.as_deref().ok_or(INVALID)?;
                n["isolated"] = json!(self.isolated(db, request)?);
            }
            n["allowed"] = json!(allowed);
        }
        if super::energy::annotate(db, self, &mut out).is_err() {
            // Never turn a corrupt preference into an execution lock or a recommendation.
            out["requirementsUnavailable"] = json!(true);
        } else if !closed && observations.is_ok() {
            for i in 0..self.data.nodes.len() {
                if self.manual_plan(db, i, &history)?.is_some() {
                    out["nodes"][i]["canTakeOver"] = json!(true);
                }
            }
        }
        for row in observations.unwrap_or_default() {
            out["nodes"][row.index]["execution"] = row.value;
        }
        if crate::project_context::publications::annotate(
            db,
            self.project,
            self.id,
            self.state == Status::Done,
            &mut out["nodes"],
        )
        .is_err()
        {
            out["publicationsUnavailable"] = json!(true);
        }
        self.continuations(db, &mut out)?;
        let recent = events(db, self.id, None)?;
        if let Some(usage) = super::methods::Origin::usage(db, self, &recent) {
            out["methodUse"] = usage;
        }
        out["events"] = json!(recent);
        Ok(out)
    }
}

const EVENT_PAGE: i64 = 128;

// The cursor is an existing event, excluded from this page. A read must
// never save the loaded projection or invalidate a pending send preview.
pub(super) fn earlier_events(
    db: &Connection,
    project: i64,
    key: Ref,
    before: i64,
    now: i64,
) -> Result<Value> {
    let flow = Flow::current(db, project, key, now)?;
    if !(2..=9_007_199_254_740_991).contains(&before)
        || !db.query_row(
            "SELECT EXISTS(SELECT 1 FROM workflow_events WHERE flow=? AND seq=? AND revision BETWEEN 1 AND ?)",
            params![flow.id, before, key.revision],
            |row| row.get::<_, bool>(0),
        )?
    {
        return Err(STALE.into());
    }
    let rows = events(db, flow.id, Some((before, key.revision)))?;
    let first = (before - EVENT_PAGE).max(1);
    if rows.len() as i64 != before - first
        || rows.iter().enumerate().any(|(i, event)| {
            event.seq != first + i as i64 || !(0..=flow.updated).contains(&event.time)
        })
    {
        return Err("工作流事件不连续，无法核对更早的记录。".into());
    }
    Ok(json!({"projectId":project, "flow":key, "before":before, "events":rows}))
}

fn events(db: &Connection, id: i64, cursor: Option<(i64, i64)>) -> Result<Vec<Event>> {
    let (before, revision) = cursor.unwrap_or((i64::MAX, i64::MAX));
    let mut query = db.prepare_cached(
        "SELECT seq,event FROM workflow_events WHERE flow=? AND seq<? AND revision BETWEEN 1 AND ?
         ORDER BY seq DESC LIMIT ?",
    )?;
    let rows = query.query_map(params![id, before, revision, EVENT_PAGE], |r| {
        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
    })?;
    let mut recent = Vec::new();
    for row in rows {
        let (seq, raw) = row?;
        let event: Event = serde_json::from_str(&raw)?;
        if seq != event.seq {
            return Err(INVALID.into());
        }
        if !event.citations.is_empty() || !event.local_files.is_empty() {
            if event.node_id.is_none() || event.state != "done" || event.agent.is_some()
                || event.handoff.is_some() || event.attempt == 0
            {
                return Err(INVALID.into());
            }
            super::handoff::check_citations(&event.citations)?;
            super::handoff::check_local_files(&event.local_files)?;
        }
        if let Some(selection) = &event.handoff {
            selection.validate_record()?;
        }
        text(&event.label, 512, false)?;
        text(&event.result, 4000, true)?;
        if let Some(reason) = &event.rejection_reason {
            let agent = event.label == super::dependencies::DECLINED;
            if event.state != "failed" || event.node_id.is_none() || event.attempt == 0
                || if agent {
                    event.request_id.is_none() || event.session_id.is_none() || !event.result.is_empty()
                } else {
                    event.label != "人工驳回" || event.request_id.is_some() || &event.result != reason
                }
            {
                return Err(INVALID.into());
            }
            text(reason, if agent { 512 } else { 4000 }, false)?;
        }
        links(&event.evidence)?;
        recent.push(event);
    }
    recent.reverse();
    Ok(recent)
}

pub(crate) fn session_clear(db: &Connection, agent: &str, session: &str) -> Result<()> {
    let locked:bool=db.query_row("SELECT EXISTS(SELECT 1 FROM workflow_attempts WHERE agent=? AND session=? AND settled IS NULL)",
        params![agent,session],|r|r.get(0))?;
    if locked {
        return Err("这段会话仍有关联的工作流请求，请先核对。".into());
    }
    Ok(())
}

pub(crate) fn attach_codex(
    db: &Connection,
    id: i64,
    session: i64,
    request: Option<&str>,
    prompt: &str,
    now: i64,
) -> Result<()> {
    if !prompt.contains(super::HEADER) {
        return Ok(());
    }
    super::interlock::open(db)?;
    let affected=db.execute(
        "UPDATE workflow_attempts SET turn_id=?1 WHERE agent='codex' AND session=?2 AND request=?3 AND proof=?4
         AND outcome='running' AND turn_id IS NULL AND started<=?5 AND EXISTS(
           SELECT 1 FROM workflow_execution_v1 x JOIN turns t ON t.id=?1 AND t.request_id=x.request
           WHERE x.request=?3 AND x.flow=workflow_attempts.flow AND x.node=workflow_attempts.node
             AND x.attempt=workflow_attempts.attempt AND t.session=?6 AND t.runtime_id=x.runtime
             AND t.model=x.model AND t.requested_effort IS x.effort)
         AND EXISTS(
           SELECT 1 FROM workflows w JOIN sessions s ON s.project=w.project AND s.id=?6
           WHERE w.id=workflow_attempts.flow AND w.state='active'
           AND json_extract(w.snapshot,'$.expiresAt')>?5 AND NOT json_extract(w.snapshot,'$.stopRequested'))",
        params![id,session.to_string(),request,super::hash(prompt)?,now,session])?;
    if affected != 1 {
        return Err(super::CHANGED.into());
    }
    Ok(())
}

const ISOLATION: &str = "已隔离未结清的请求，保留会话与轮次占用";

impl Flow {
    fn isolated(&self, db: &Connection, request: &str) -> Result<bool> {
        Ok(db.query_row(
            "SELECT EXISTS(SELECT 1 FROM workflow_events WHERE flow=? AND
            json_extract(event,'$.requestId')=? AND json_extract(event,'$.label')=?)",
            params![self.id, request, ISOLATION],
            |r| r.get(0),
        )?)
    }
    // This is an audit-only stopping path. No new dispatch, release, forced
    // outcome, copy of the prompt or user assertion of provider completion.
    pub(super) fn isolate(
        &mut self,
        db: &Connection,
        i: usize,
        request: &str,
        reason: String,
        evidence: Vec<String>,
        now: i64,
    ) -> Result<()> {
        let node = &self.data.nodes[i];
        if node.state != State::Unknown
            || node.request_id.as_deref() != Some(request)
            || self.isolated(db, request)?
        {
            return Err(STALE.into());
        }
        text(&reason, 512, false)?;
        links(&evidence)?;
        if !self.data.stop_requested {
            self.control(Control::Stop, now)?
        }
        self.record(Some(i), ISOLATION);
        let event = self.changes.last_mut().ok_or(INVALID)?;
        event.result = reason;
        event.evidence = evidence;
        Ok(())
    }
}

//! Read local, settled public messages only. Avoid the Status path, which
//! inspects installed providers and may reconnect a previously lost process.
use super::*;
use crate::project_context::{
    fingerprint, fresh_approval, source_label, Route, Side, Source, HANDOFF_INVALID, HEADER,
};

const CHANGED: &str = "会话不可用或归属已改变，请重新选择。";

pub(super) struct Grant {
    project: i64,
    fingerprint: Vec<u8>,
    resource_check: Option<Vec<u8>>,
    issued: i64,
    claimed: bool,
    ticket: String,
}

fn display_key(key: &str) -> &str {
    if key == "dsh" {
        "deepseek-harness"
    } else {
        key
    }
}

fn settled(session: &SessionRecord, turn: &TurnRecord) -> bool {
    session.selection_drift.is_none()
        && workflow_access::bound_outcome(session, turn).is_some_and(|outcome| {
            workflow_access::complete_text(turn, outcome)
                && crate::workflow::deliverable(&outcome.text, 256 * 1024).is_ok()
        })
}

fn unique_origin(book: &Book, row: &SessionRecord) -> bool {
    !book.sessions.iter().any(|other| {
        other.id != row.id
            && other.agent == row.agent
            && other.native_session_id == row.native_session_id
    })
}

fn fresh<'a>(
    inner: &'a Inner,
    project: i64,
    agent: &str,
    session: &str,
    model: &str,
) -> Result<&'a SessionRecord, String> {
    let mut rows = inner.book.sessions.iter().filter(|row| row.id == session);
    let row = rows.next().ok_or(HANDOFF_INVALID)?;
    if rows.next().is_some()
        || row.project_id != Some(project)
        || display_key(&row.agent) != agent
        || row.model.as_deref() != Some(model)
        || row.lifecycle() != Lifecycle::default()
        || !row.turns.is_empty()
        || row.selection_drift.is_some()
        || inner.store_error.is_some()
        || inner.closed
        || row.native_session_id.as_deref().is_none_or(str::is_empty)
        || inner.book.sessions.iter().any(|s| {
            s.agent == row.agent && s.id != row.id && s.native_session_id == row.native_session_id
        })
    {
        return Err(HANDOFF_INVALID.into());
    }
    Ok(row)
}

impl Host {
    pub(crate) fn append_context_sources(
        &self,
        project: i64,
        choices: &mut Vec<Value>,
    ) -> Result<(), String> {
        let inner = self.inner.try_lock().map_err(|_| CHANGED)?;
        if inner.closed || inner.store_error.is_some() || !self.book_current() {
            return Err(CHANGED.into());
        }
        for row in inner
            .book
            .sessions
            .iter()
            .rev()
            .filter(|s| s.project_id == Some(project) && !s.lifecycle().archived)
        {
            if PreviewAgent::from_key(&row.agent).is_none() || !unique_origin(&inner.book, row) {
                continue;
            }
            for (index, turn) in row.turns.iter().enumerate().rev() {
                if settled(row, turn) {
                    choices.push(json!({
                        "agentId":display_key(&row.agent), "sessionId":row.id,
                        "revision":row.lifecycle().revision,"title":source_label(&row.title), "turn":index+1,
                    }));
                }
            }
        }
        Ok(())
    }

    // Convert a settled workflow request to the existing project excerpt
    // origin. Session IDs alone never choose a turn or its owner.
    pub(crate) fn result_origin(
        &self,
        project: i64,
        provider: crate::provider_driver::Provider,
        id: &str,
        request: &str,
    ) -> crate::Result<Source> {
        let inner = self.inner.try_lock().map_err(|_| CHANGED)?;
        let row = workflow_access::session(&inner, project, provider, id).ok_or(CHANGED)?;
        if !self.book_current() || row.lifecycle().archived || !unique_origin(&inner.book, row) {
            return Err(CHANGED.into());
        }
        let mut matches = row
            .turns
            .iter()
            .enumerate()
            .filter(|(_, turn)| turn.request == request);
        let (index, turn) = matches.next().ok_or(CHANGED)?;
        if matches.next().is_some() || !settled(row, turn) {
            return Err(CHANGED.into());
        }
        Ok(Source {
            agent_id: display_key(&row.agent).into(),
            session_id: id.into(),
            revision: i64::try_from(row.lifecycle().revision)?,
            turn: i64::try_from(index + 1)?,
            side: Side::Agent,
        })
    }

    pub(crate) fn project_source_text(
        &self,
        project: i64,
        source: &Source,
    ) -> Result<String, String> {
        let inner = self.inner.try_lock().map_err(|_| CHANGED)?;
        if inner.closed || inner.store_error.is_some() || !self.book_current() {
            return Err(CHANGED.into());
        }
        let mut matches = inner
            .book
            .sessions
            .iter()
            .filter(|s| s.id == source.session_id);
        let row = matches.next().ok_or(CHANGED)?;
        if matches.next().is_some()
            || source.turn <= 0
            || !unique_origin(&inner.book, row)
            || row.project_id != Some(project)
            || row.lifecycle().archived
            || i64::try_from(row.lifecycle().revision).ok() != Some(source.revision)
            || PreviewAgent::from_key(&row.agent).is_none()
            || display_key(&row.agent) != source.agent_id
        {
            return Err(CHANGED.into());
        }
        assert_no_reparse_chain(&self.root, &self.book_path).map_err(|_| CHANGED)?;
        if load_book(&self.book_path).map_err(|_| CHANGED)? != inner.book {
            return Err(CHANGED.into());
        }
        let index = usize::try_from(source.turn - 1).map_err(|_| CHANGED)?;
        let turn = row
            .turns
            .get(index)
            .filter(|t| settled(row, t))
            .ok_or(CHANGED)?;
        Ok(match source.side {
            Side::Human => turn.prompt.clone(),
            Side::Agent => turn.outcome.as_ref().ok_or(CHANGED)?.text.clone(),
        })
    }

    pub(crate) fn retain_context_project(&self, project: Option<i64>) -> Result<(), String> {
        let mut slot = self.context_grant.lock().map_err(|_| HANDOFF_INVALID)?;
        if slot.as_ref().is_some_and(|g| Some(g.project) != project) {
            *slot = None;
        }
        Ok(())
    }

    pub(crate) fn revoke_project_context(&self, project: i64) -> Result<(), String> {
        let mut slot = self.context_grant.lock().map_err(|_| HANDOFF_INVALID)?;
        if slot.as_ref().is_some_and(|grant| grant.project == project) {
            *slot = None;
        }
        Ok(())
    }

    pub(crate) fn discard_context_ticket(&self, project: i64, ticket: &str) -> Result<(), String> {
        let mut slot = self.context_grant.lock().map_err(|_| HANDOFF_INVALID)?;
        if slot
            .as_ref()
            .is_some_and(|g| g.project == project && g.ticket == ticket)
        {
            *slot = None;
        }
        Ok(())
    }

    pub(crate) fn verify_context_route(&self, agent: &str, route: &Route) -> Result<(), String> {
        let inner = self.inner.try_lock().map_err(|_| HANDOFF_INVALID)?;
        let key = if agent == "deepseek-harness" {
            "dsh"
        } else {
            agent
        };
        let connection = inner.connections.get(key).ok_or(HANDOFF_INVALID)?;
        if inner.closed
            || inner.store_error.is_some()
            || !self.book_current()
            || connection.blocked
            || connection.auth_state == PreviewAuthState::NeedsLogin
            || connection.client.runtime_id() != route.runtime_id
            || connection.runtime_id != route.runtime_id
            || route.catalog_epoch.is_some()
        {
            return Err(HANDOFF_INVALID.into());
        }
        Ok(())
    }

    pub(crate) fn context_session_count(&self) -> Result<i64, String> {
        let inner = self.inner.try_lock().map_err(|_| HANDOFF_INVALID)?;
        if inner.closed || inner.store_error.is_some() || !self.book_current() {
            return Err(CHANGED.into());
        }
        i64::try_from(inner.book.sessions.len()).map_err(|_| CHANGED.into())
    }

    pub(crate) fn approve_project_dispatch(
        &self,
        floor: i64,
        project: i64,
        ticket: &str,
        issued: i64,
        agent: &str,
        session: &str,
        model: &str,
        route: Option<&Route>,
        text: &str,
        resource_check: Option<Vec<u8>>,
    ) -> Result<(), String> {
        let inner = self.inner.try_lock().map_err(|_| HANDOFF_INVALID)?;
        if !self.book_current() {
            return Err(HANDOFF_INVALID.into());
        }
        let row = fresh(&inner, project, agent, session, model)?;
        if !inner
            .book
            .sessions
            .iter()
            .skip(usize::try_from(floor).map_err(|_| HANDOFF_INVALID)?)
            .any(|new| new.id == row.id)
        {
            return Err(HANDOFF_INVALID.into());
        }
        let actual = inner
            .connections
            .get(&row.agent)
            .map(|conn| Route::new(conn.client.runtime_id(), None, row.effort.as_deref()));
        if actual.as_ref() != route || !fresh_approval(issued) {
            return Err(HANDOFF_INVALID.into());
        }
        let proof = fingerprint(&(agent, row, text, route)).map_err(|_| HANDOFF_INVALID)?;
        let mut slot = self.context_grant.lock().map_err(|_| HANDOFF_INVALID)?;
        *slot = Some(Grant {
            project,
            fingerprint: proof,
            resource_check,
            issued,
            claimed: false,
            ticket: ticket.to_owned(),
        });
        Ok(())
    }

    // Claim once under the book lock. Leave a revocable identity in the
    // separate slot until the transport is actually about to enqueue. A
    // preflight error can never restore this grant to the unclaimed state.
    pub(super) fn check_context_dispatch(
        &self,
        inner: &Inner,
        agent: PreviewAgent,
        session: &str,
        model: &str,
        effort: Option<&str>,
        text: &str,
    ) -> Result<Option<String>, String> {
        if !text.contains(HEADER.trim()) {
            return Ok(None);
        }
        let mut slot = self.context_grant.lock().map_err(|_| HANDOFF_INVALID)?;
        let mut grant = slot.take().ok_or(HANDOFF_INVALID)?;
        let key = display_key(agent.key());
        let row = fresh(inner, grant.project, key, session, model)?;
        let route = inner
            .connections
            .get(&row.agent)
            .map(|conn| Route::new(conn.client.runtime_id(), None, effort));
        let proof = fingerprint(&(key, row, text, route)).map_err(|_| HANDOFF_INVALID)?;
        if grant.claimed
            || grant.fingerprint != proof
            || row.effort.as_deref() != effort
            || !fresh_approval(grant.issued)
        {
            return Err(HANDOFF_INVALID.into());
        }
        let ticket = grant.ticket.clone();
        grant.claimed = true;
        *slot = Some(grant);
        Ok(Some(ticket))
    }

    pub(super) fn arm_context_dispatch(&self, ticket: &str) -> Result<(), String> {
        let mut slot = self.context_grant.lock().map_err(|_| HANDOFF_INVALID)?;
        if !slot
            .as_ref()
            .is_some_and(|g| g.ticket == ticket && g.claimed)
        {
            return Err(HANDOFF_INVALID.into());
        }
        let grant = slot.take().ok_or(HANDOFF_INVALID)?;
        if !fresh_approval(grant.issued) {
            return Err(HANDOFF_INVALID.into());
        }
        crate::project_context::recheck_resources(grant.resource_check.as_deref())
            .map_err(|_| HANDOFF_INVALID.into())
    }
}

#[cfg(test)]
impl Host {
    pub(crate) fn isolated_context_book(root: PathBuf) -> Self {
        Self::new(root).with_no_provider(true)
    }

    pub(crate) fn fixture_context_session(&self, project: i64, session: &str) {
        let mut inner = self.inner.lock().unwrap();
        let row: SessionRecord = serde_json::from_value(json!({
            "id":session,"title":"重复标题","agent":"dsh","projectId":project,"cwd":"/synthetic",
            "nativeSessionId":format!("native-{session}"),"model":"model-b","createdAt":1,"turns":[]
        }))
        .unwrap();
        inner.book.sessions.push(row);
    }

    pub(crate) fn fixture_dispatch(
        &self,
        id: &str,
        model: &str,
        message: &str,
    ) -> Result<(), String> {
        let inner = self.inner.lock().unwrap();
        assert!(self.is_no_provider_mode());
        assert!(inner.start_attempts.is_empty());
        let ticket =
            self.check_context_dispatch(&inner, PreviewAgent::Dsh, id, model, None, message)?;
        ticket.map_or(Ok(()), |t| self.arm_context_dispatch(&t))
    }

    pub(crate) fn fixture_move_target(&self, id: &str, project: i64) {
        let mut inner = self.inner.lock().unwrap();
        let target = inner
            .book
            .sessions
            .iter_mut()
            .find(|row| row.id == id)
            .unwrap();
        target.project_id = Some(project);
        target.lifecycle = Some(Lifecycle {
            revision: target.lifecycle().revision + 1,
            archived: false,
        });
    }
}

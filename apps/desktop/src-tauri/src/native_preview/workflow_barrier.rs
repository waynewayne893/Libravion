//! No provider operation is allowed during recovery. Only an exact pre-image
//! AND a still unconsumed SQLite stamp can prove an interrupted preflight.
//! An armed request without a verifiable terminal record stays quarantined.
use super::*;
use crate::workflow::{hash, Admission, Receipt, Target, CHANGED, UNAVAILABLE};

// This value exists only on disk between two atomic book replacements. It
// projects to UNKNOWN on restart, including in older fail-closed readers.
pub(super) const PREPARING: &str = "workflowPreparing";
const NEVER_SENT: &str = "已核对发送前的两份记录，本次未送出。请重新核对模型和额度。";

pub(super) fn fingerprint(book: &Book, runtime: &str) -> crate::Result<String> {
    hash(("acp/book/v1", runtime, book))
}

fn session_key(row: &SessionRecord, runtime: &str) -> crate::Result<String> {
    hash(("acp/session/v1", runtime, row))
}

// Never infer an empty ledger from a missing file. Require the actual book
// emitted by persist_book, including explicit nulls, and the validated view
// held by this Host. parse_book normalizes interrupted turns to UNKNOWN.
pub(super) fn durable(path: &Path) -> Option<(Book, Book)> {
    if !std::fs::symlink_metadata(path).ok()?.is_file() {
        return None;
    }
    let bytes = book_store::read(path).ok()??;
    let raw: Book = serde_json::from_slice(&bytes).ok()?;
    if serde_json::to_vec_pretty(&raw).ok()? != bytes {
        return None;
    }
    let loaded = parse_book(&bytes).ok()?;
    Some((raw, loaded))
}

pub(super) fn verify_before(host: &Host, inner: &Inner, request: &str) -> Result<(), String> {
    let (raw, loaded) = durable(&host.book_path).ok_or(UNAVAILABLE)?;
    if raw != inner.book
        || loaded != inner.book
        || raw
            .sessions
            .iter()
            .any(|s| s.turns.iter().any(|t| t.request == request))
    {
        return Err(UNAVAILABLE.into());
    }
    Ok(())
}

pub(super) fn arm(
    host: &Host,
    book: &mut Book,
    index: usize,
    request: &str,
    runtime: &str,
    gate: &Admission,
) -> Result<(), AcpError> {
    let invalid = || AcpError::Invalid(CHANGED.into());
    let slot = host.active.lock().map_err(|_| invalid())?;
    let row = book.sessions.get(index).ok_or_else(invalid)?;
    if !slot.as_ref().is_some_and(|a| {
        a.workflow && a.id == row.id && a.agent == row.agent && a.request == request && !a.cancel
    }) || !durable(&host.book_path).is_some_and(|(raw, _)| raw == *book)
    {
        return Err(invalid());
    }
    let mut prior = book.clone();
    let last = prior.sessions[index].turns.pop().ok_or_else(invalid)?;
    if last.state != PREPARING || last.request != request {
        return Err(invalid());
    }
    // Both gates must complete before allowing the transport to enqueue.
    // A failure after consuming the stamp never recreates negative proof.
    gate.arm_acp(
        &fingerprint(&prior, runtime).map_err(|_| invalid())?,
        &session_key(&prior.sessions[index], runtime).map_err(|_| invalid())?,
        &last.prompt,
    )
    .map_err(|_| invalid())?;
    let mut next = prior;
    next.sessions[index].turns.push(TurnRecord {
        state: PreviewTurnState::Pending.as_str().into(),
        ..last
    });
    host.persist_book(&next).map_err(|_| invalid())?;
    *book = next;
    Ok(())
}

fn legacy(row: &SessionRecord, t: &Target<'_>, runtime: &str) -> crate::Result<String> {
    hash((
        t.project,
        t.agent,
        t.session,
        row.native_session_id.as_deref().ok_or(UNAVAILABLE)?,
        runtime,
        row.lifecycle().revision,
        row.turns.len(),
        &row.model,
        &row.effort,
        row.created_at,
    ))
}

pub(super) fn reconcile(
    host: &Host,
    inner: &mut Inner,
    t: Target<'_>,
    stamp: &str,
) -> crate::Result<Receipt> {
    use Receipt::*;
    let Some(current) = super::workflow_access::session(inner, t.project, t.agent, t.session)
    else {
        return Ok(Unknown);
    };
    let Some((raw, loaded)) = durable(&host.book_path) else {
        return Ok(Unknown);
    };
    if loaded != inner.book
        || current
            .native_session_id
            .as_ref()
            .is_none_or(|s| s.trim().is_empty())
        || current.lifecycle().archived
        || current.selection_drift.is_some()
    {
        return Ok(Unknown);
    }
    let Some((runtime, n)) = t.request.rsplit_once('-') else {
        return Ok(Unknown);
    };
    if runtime.is_empty() || n.parse::<usize>().ok().is_none_or(|n| n == 0) {
        return Ok(Unknown);
    }
    let Some(index) = raw.sessions.iter().position(|s| s.id == t.session) else {
        return Ok(Unknown);
    };
    let positions = raw
        .sessions
        .iter()
        .enumerate()
        .flat_map(|(i, s)| {
            s.turns
                .iter()
                .enumerate()
                .filter_map(move |(j, r)| (r.request == t.request).then_some((i, j)))
        })
        .collect::<Vec<_>>();
    if positions.len() > 1 || positions.first().is_some_and(|(i, _)| *i != index) {
        return Ok(Unknown);
    }
    let mut prior = raw.clone();
    let turn = if let Some(&(_, j)) = positions.first() {
        let r = &raw.sessions[index].turns[j];
        if hash(&r.prompt)? != t.proof {
            return Ok(Unknown);
        }
        prior.sessions[index].turns.truncate(j);
        Some(r)
    } else {
        None
    };
    let before = &prior.sessions[index];
    let reserved = t.reserved(&fingerprint(&prior, runtime)?)? == stamp;
    if reserved {
        // A release requires an unchanged, complete previous ledger. Appended
        // turns, malformed fields, identity changes or an actual pending wire
        // record are not evidence that the original writer never acquired it.
        if parse_book(&serde_json::to_vec(&prior)?).ok().as_ref() != Some(&prior)
            || session_locked(before)
            || before.agent != current.agent
            || prior
                .sessions
                .iter()
                .filter(|s| s.agent == before.agent)
                .map(|s| s.turns.len())
                .sum::<usize>()
                .checked_add(1)
                .is_none_or(|count| count.to_string() != n)
        {
            return Ok(Unknown);
        }
        match turn {
            None => {
                // Do not reuse the same transport counter after an orphaned
                // reservation. A new runtime will have its own request id.
                if let Some(conn) = inner
                    .connections
                    .get_mut(&before.agent)
                    .filter(|c| c.client.runtime_id() == runtime)
                {
                    conn.blocked = true;
                    conn.block_reason = Some("请重新连接后再开始新轮次。".into());
                }
            }
            Some(r)
                if matches!(r.state.as_str(), PREPARING | "notSent")
                    && !r.cancel_registered
                    && !r.reconciled
                    && r.outcome.is_none()
                    && before.turns.len() + 1 == current.turns.len() =>
            {
                if r.state == PREPARING {
                    let mut next = prior;
                    let mut closed = r.clone();
                    closed.state = PreviewTurnState::NotSent.as_str().into();
                    next.sessions[index].turns.push(closed);
                    if host.persist_book(&next).is_err() {
                        inner.store_error =
                            Some("接续记录未能安全写入，请保留现场并重启核对。".into());
                        return Ok(Unknown);
                    }
                    inner.book = next;
                }
            }
            _ => return Ok(Unknown),
        }
        return Ok(Failed(NEVER_SENT));
    }
    // Previously released builds carry only a session stamp. Accept their
    // genuine terminal records, never absence, an incomplete or a new turn.
    let Some(turn) = turn else { return Ok(Unknown) };
    let armed = t.armed(&session_key(before, runtime)?)?;
    if turn.state == "notSent" {
        if turn.cancel_registered || hash(("acp/unqueued/v1", &armed))? != stamp {
            return Ok(Unknown);
        }
    } else if armed != stamp && legacy(before, &t, runtime)? != stamp {
        return Ok(Unknown);
    }
    super::workflow_access::receipt(inner, t)
}

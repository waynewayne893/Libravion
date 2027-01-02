//! Inspect only the local ACP book. Never issue a status, login, reconnect
//! or agent operation while previewing or reconciling a workflow.
use super::*;
use crate::{
    provider_driver::Provider,
    workflow::{hash, Admission, Receipt, Send, Target, CHANGED, UNAVAILABLE},
};

pub(super) fn session<'a>(
    inner: &'a Inner,
    project: i64,
    agent: Provider,
    id: &str,
) -> Option<&'a SessionRecord> {
    if inner.closed || inner.store_error.is_some() {
        return None;
    }
    let key = agent.acp().ok()?.key();
    let mut records = inner.book.sessions.iter().filter(|s| s.id == id);
    let row = records.next()?;
    (records.next().is_none() && row.agent == key && row.project_id == Some(project)).then_some(row)
}

fn verify_model(row: &SessionRecord, agent: Provider) -> crate::Result<()> {
    if agent != Provider::DeepSeekHarness {
        return Ok(());
    }
    // Use the same live account catalog predicate as the native send.
    // Keep the reviewed selector byte-for-byte fixed at dispatch.
    let selected = row.model.as_deref().zip(row.config.as_ref()).is_some_and(|(model, config)| {
        model == r#"["deepseek-account","deepseek-flash"]"#
            && crate::provider_driver::dsh_catalog::selected(config, model)
    });
    if !selected {
        return Err(crate::provider_driver::dsh_catalog::UNAVAILABLE.into());
    }
    Ok(())
}

#[test]
fn only_a_unique_current_account_flash_is_eligible() -> crate::Result<()> {
    let flash = r#"["deepseek-account","deepseek-flash"]"#;
    let option = json!({"group":"deepseek-account","groupName":"DeepSeek Account",
        "name":"DeepSeek-V4.1-Flash","value":flash});
    let row = json!({"id":"a","agent":"dsh","title":"A","cwd":"isolated","createdAt":1,
        "model":flash,"turns":[],"config":{"modelConfigId":"model","models":[option],"efforts":[],"currentModel":flash}});
    let check = |v: Value| -> crate::Result<()> {
        verify_model(&serde_json::from_value(v)?, Provider::DeepSeekHarness)
    };
    check(row.clone())?;
    for (key, value) in [
        ("/config/modelConfigId", json!("wrong")),
        ("/config/models", json!([option,option])),
        ("/config/models", json!([option, {
            "group":"deepseek-account", "groupName":"DeepSeek Account",
            "name":"DeepSeek-V4.1-Flash", "value":"other"
        }])),
        ("/config/models/0/group", json!("api")),
        ("/config/models/0/name", json!("DeepSeek-V4.1-Pro")),
        ("/config/currentModel", json!("unknown")),
        ("/model", json!("deepseek-flash")),
        ("/config", Value::Null),
    ] {
        let mut changed = row.clone();
        *changed.pointer_mut(key).unwrap() = value;
        assert!(check(changed).is_err());
    }
    Ok(())
}

#[test]
fn workflow_minimax_preview_rechecks_subscription_and_session_without_sending() -> crate::Result<()>
{
    use crate::agent_auth::{AuthAgent, AuthRecord};
    let root = tempfile::Builder::new()
        .prefix("workflow-mcode-")
        .tempdir()?;
    let node = std::env::split_paths(&std::env::var_os("PATH").ok_or("PATH")?)
        .map(|p| p.join(if cfg!(windows) { "node.exe" } else { "node" }))
        .find(|p| p.is_file())
        .ok_or("Node required for synthetic ACP")?;
    let auth = crate::agent_auth::Host::new(false, false);
    let set = |billing: &str, checked_at: u64| {
        auth.set_record_for_test(
            AuthAgent::MiniMaxCode,
            AuthRecord {
                status: "signedIn".into(),
                billing_source: billing.into(),
                checked_at: Some(checked_at),
                account_label: None,
                email_masked: None,
                reason: None,
                ide_detected: None,
            },
        );
    };
    set("subscription", now_secs());
    let host = Host::new(root.path().into())
        .with_test_peer(
            node,
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/native-preview-peer.mjs"),
            "normal",
        )
        .with_auth_host(auth.clone())
        .with_minimax_ttl_for_test(Duration::from_secs(60));
    let agent = PreviewAgent::MiniMaxCode;
    host.handle(Request::Connect { agent }, |_| {})?;
    let created = host.handle(
        Request::NewInProject {
            agent,
            project_id: 1,
        },
        |_| {},
    )?;
    let id = created["createdSessionId"]
        .as_str()
        .ok_or("missing session")?;
    let row = created["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["id"] == id)
        .unwrap();
    let destination = crate::workflow::Destination {
        model: row["model"].as_str().unwrap().to_owned(),
        effort: row["effort"].as_str().map(str::to_owned),
        runtime_id: created["agents"]["minimax-code"]["runtime"]
            .as_str()
            .unwrap()
            .to_owned(),
        catalog_epoch: None,
    };
    let preview = || host.workflow_stamp(1, Provider::MiniMaxCode, id, &destination, true);
    let initial = preview()?;
    set("payg_api", now_secs());
    assert!(preview().is_err(), "billing changed after session creation");
    set("subscription", now_secs().saturating_sub(120));
    assert!(preview().is_err(), "account evidence expired");
    set("subscription", now_secs());
    assert_eq!(preview()?, initial);
    host.expire_minimax_proof_for_test(id, Duration::from_secs(120));
    assert!(preview().is_err(), "session proof expired");
    let after = host.handle(Request::Status {}, |_| {})?;
    assert_eq!(
        created["agents"]["minimax-code"]["next"],
        after["agents"]["minimax-code"]["next"]
    );
    assert!(!root
        .path()
        .join("workspaces/minimax-code/peer-prompt-count.txt")
        .exists());
    host.handle(Request::Disconnect { agent }, |_| {})?;
    Ok(())
}

fn stamp(inner: &Inner, project: i64, agent: Provider, id: &str) -> crate::Result<String> {
    let row = session(inner, project, agent, id).ok_or(UNAVAILABLE)?;
    verify_model(row, agent)?;
    if row.lifecycle().archived || row.selection_drift.is_some() || session_locked(row) {
        return Err(UNAVAILABLE.into());
    }
    let connection = inner.connections.get(&row.agent).ok_or(UNAVAILABLE)?;
    let native = row.native_session_id.as_ref().ok_or(UNAVAILABLE)?;
    if connection.blocked || !connection.open.contains(native) {
        return Err(UNAVAILABLE.into());
    }
    super::workflow_barrier::fingerprint(&inner.book, connection.client.runtime_id())
}

pub(super) fn admit(
    inner: &Inner,
    admission: &mut Admission,
    agent: PreviewAgent,
    id: &str,
    request: &str,
    prompt: &str,
) -> Result<(), String> {
    let agent = match agent {
        PreviewAgent::Dsh => Provider::DeepSeekHarness,
        PreviewAgent::Antigravity => Provider::Antigravity,
        PreviewAgent::MiniMaxCode => Provider::MiniMaxCode,
        PreviewAgent::CursorAgent => return Err(UNAVAILABLE.into()),
    };
    let stamp = stamp(inner, admission.project(), agent, id).map_err(|_| UNAVAILABLE)?;
    let row = session(inner, admission.project(), agent, id).ok_or(UNAVAILABLE)?;
    let runtime = inner.connections.get(&row.agent).ok_or(UNAVAILABLE)?.client.runtime_id();
    admission
        .admit(Send {
            agent,
            session: id,
            request,
            prompt,
            stamp: &stamp,
            destination: crate::workflow::Destination {
                runtime_id: runtime.to_owned(), catalog_epoch: None,
                model: row.model.clone().ok_or(UNAVAILABLE)?, effort: row.effort.clone(),
            },
        })
        .map_err(|_| CHANGED.to_owned())
}

pub(super) fn bound_outcome<'a>(
    row: &SessionRecord,
    turn: &'a TurnRecord,
) -> Option<&'a AcpPromptOutcome> {
    let outcome = turn.outcome.as_ref()?;
    let number = turn
        .request
        .strip_prefix(&outcome.runtime_id)?
        .strip_prefix('-')?;
    (turn.state == "completed"
        && !outcome.session_id.trim().is_empty()
        && Some(&outcome.session_id) == row.native_session_id.as_ref()
        && outcome.request_id == turn.request
        && !outcome.runtime_id.trim().is_empty()
        && number
            .parse::<usize>()
            .is_ok_and(|n| n > 0 && n.to_string() == number))
    .then_some(outcome)
}

pub(super) fn complete_text(turn: &TurnRecord, outcome: &AcpPromptOutcome) -> bool {
    outcome.business_result == AcpBusinessResult::Text
        && !turn.cancel_registered
        && !outcome.permission_requested
        && !outcome.stop_confirmed
        && outcome.stop_reason == "end_turn"
        && !outcome.text.trim().is_empty()
}

pub(super) fn receipt(inner: &Inner, target: Target<'_>) -> crate::Result<Receipt> {
    let Some(row) = session(inner, target.project, target.agent, target.session) else {
        return Ok(Receipt::Unknown);
    };
    let mut turns = row
        .turns
        .iter()
        .filter(|turn| turn.request == target.request);
    let Some(turn) = turns.next() else {
        return Ok(Receipt::Absent);
    };
    if turns.next().is_some() || hash(&turn.prompt)? != target.proof {
        return Ok(Receipt::Unknown);
    }
    if turn.state == "notSent" && turn.outcome.is_none() && !turn.reconciled {
        return Ok(Receipt::Failed("宿主确认该请求未发出，请核对会话"));
    }
    let Some(outcome) = bound_outcome(row, turn) else {
        return Ok(Receipt::Unknown);
    };
    Ok(match outcome.business_result {
        AcpBusinessResult::Text if turn.cancel_registered || outcome.stop_confirmed => {
            Receipt::Unknown
        }
        AcpBusinessResult::Text if outcome.permission_requested => {
            Receipt::Failed("工具权限未获批准，请在关联会话中核对并调整目标")
        }
        AcpBusinessResult::Text if complete_text(turn, outcome) => {
            Receipt::Completed(outcome.text.clone())
        }
        AcpBusinessResult::Cancelled if !outcome.stop_confirmed => Receipt::Unknown,
        AcpBusinessResult::Cancelled => Receipt::Failed("关联会话已确认取消"),
        AcpBusinessResult::Truncated => Receipt::Failed("回复未完成，请核对轮次和额度"),
        AcpBusinessResult::Refused => Receipt::Failed("请求被拒绝，请核对任务范围"),
        AcpBusinessResult::Empty => Receipt::Failed("本轮无有效回复，请核对会话"),
        _ => Receipt::Unknown,
    })
}

impl Host {
    pub(crate) fn request_workflow_stop(
        &self,
        provider: Provider,
        session: &str,
        request: &str,
    ) -> bool {
        let Ok(agent) = provider.acp() else {
            return false;
        };
        let Ok(mut slot) = self.active.lock() else {
            return false;
        };
        let Some(current) = slot.as_mut() else {
            return false;
        };
        if !current.workflow
            || current.agent != agent.key()
            || current.id != session
            || current.request != request
            || current.cancel
        {
            return false;
        }
        current.cancel = true;
        true
    }
    // Read the same local evidence as the native sender. Do not reconnect,
    // drain the transport or refresh login while issuing a preview. The
    // sender still enforces the current proof again before any reservation.
    fn verify_minimax_preview(
        &self,
        inner: &Inner,
        row: &SessionRecord,
        target: &crate::workflow::Destination,
    ) -> crate::Result<()> {
        let connection = inner.connections.get(&row.agent).ok_or(UNAVAILABLE)?;
        #[cfg(target_os = "macos")]
        if matches!(connection.job, OwnedProcess::MacObserved { .. })
            || self.is_mac_personal(PreviewAgent::MiniMaxCode)
        {
            mac_personal_acp::prompt_billing_guard(PreviewAgent::MiniMaxCode)?;
        }
        let billing = self.verify_minimax_billing_source()?;
        let id = row.native_session_id.as_deref().ok_or(UNAVAILABLE)?;
        let proof = connection.minimax_proofs.get(id).ok_or(UNAVAILABLE)?;
        let binding = connection.client.session(id).ok_or(UNAVAILABLE)?;
        let catalog =
            filter_minimax_subscription_catalog(binding.config.clone().ok_or(UNAVAILABLE)?);
        if !proof.permission_default
            || proof.verified_at.elapsed() > self.minimax_evidence_ttl()
            || proof.billing_source != billing
            || proof.actual_model != target.model
            || proof.actual_effort != target.effort
            || binding.selected_model != target.model
            || binding.selected_effort != target.effort
            || catalog.current_model.as_deref() != Some(target.model.as_str())
            || catalog
                .models
                .iter()
                .filter(|m| m.value == target.model)
                .count()
                != 1
        {
            return Err("请重新核对 MiniMax Code 的订阅、会话权限和所选模型。".into());
        }
        Ok(())
    }

    pub(crate) fn workflow_stamp(
        &self,
        project: i64,
        agent: Provider,
        id: &str,
        target: &crate::workflow::Destination,
        fresh: bool,
    ) -> crate::Result<String> {
        let inner = self.inner.try_lock().map_err(|_| UNAVAILABLE)?;
        if !self.book_current() {
            return Err(UNAVAILABLE.into());
        }
        let row = session(&inner, project, agent, id).ok_or(UNAVAILABLE)?;
        if (fresh || row.lifecycle().revision > 0) && !row.turns.is_empty() {
            return Err("复核或独立复算须使用本项目中全新的会话。".into());
        }
        if target.catalog_epoch.is_some()
            || row.model.as_deref() != Some(target.model.as_str())
            || row.effort != target.effort
            || target.model.trim().is_empty()
            || !inner
                .connections
                .get(&row.agent)
                .is_some_and(|c| c.client.runtime_id() == target.runtime_id)
        {
            return Err(CHANGED.into());
        }
        if agent == Provider::MiniMaxCode {
            self.verify_minimax_preview(&inner,row,target)?;
        }
        stamp(&inner, project, agent, id)
    }
    pub(crate) fn workflow_source(&self, target: Target<'_>) -> crate::Result<Receipt> {
        let inner = self.inner.try_lock().map_err(|_| UNAVAILABLE)?;
        if !self.book_current() {
            return Err(UNAVAILABLE.into());
        }
        let row =
            session(&inner, target.project, target.agent, target.session).ok_or(UNAVAILABLE)?;
        let (_, saved) = super::workflow_barrier::durable(&self.book_path).ok_or(UNAVAILABLE)?;
        if saved != inner.book || row.lifecycle().archived || row.selection_drift.is_some() {
            return Err(UNAVAILABLE.into());
        }
        receipt(&inner, target)
    }

    pub(crate) fn workflow_receipt(
        &self,
        target: Target<'_>,
        stamp: &str,
    ) -> crate::Result<Receipt> {
        let Ok(mut inner) = self.inner.try_lock() else {
            return Ok(Receipt::Unknown);
        };
        super::workflow_barrier::reconcile(self, &mut inner, target, stamp)
    }
}

pub(super) fn ordinary(core: &crate::Core, agent: PreviewAgent, id: &str) -> Result<(), String> {
    let key = if agent == PreviewAgent::Dsh {
        "deepseek-harness"
    } else {
        agent.key()
    };
    crate::workflow::session_clear(&core.db()?.0, key, id)
        .map_err(|_| "这段会话有未结清的工作流请求，请先到工作流中核对。".into())
}

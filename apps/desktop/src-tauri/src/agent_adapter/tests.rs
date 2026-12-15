use super::*;
use crate::continuity::{self, ledger};
use crate::store::Store;
use rusqlite::Connection;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use crate::Result;

#[path = "governance_tests.rs"]
mod governance_tests;

const MODEL: &str = "gpt-6.3-astra";
const REQUEST_ID: &str = "00000000-0000-0000-0000-000000000001";

fn ok<T>(value: AdapterResult<T>) -> T {
    value.expect("adapter operation should succeed")
}

struct Family {
    identity: AdapterIdentity,
    account: AccountId,
    runtime: RuntimeId,
    pool: PoolId,
}

fn pid(value: &str) -> ProviderId {
    ProviderId::new(value).unwrap()
}

fn aid(value: &str) -> AdapterId {
    AdapterId::new(value).unwrap()
}

fn agid(value: &str) -> AgentId {
    AgentId::new(value).unwrap()
}

fn acid(value: &str) -> AccountId {
    AccountId::new(value).unwrap()
}

fn rtid(value: &str) -> RuntimeId {
    RuntimeId::new(value).unwrap()
}

fn poolid(value: &str) -> PoolId {
    PoolId::new(value).unwrap()
}

fn register_family(
    registry: &mut AgentRegistry,
    provider: &str,
    adapter: &str,
    version: &str,
    agent: &str,
    account: &str,
    runtime: &str,
    pool: &str,
) -> Family {
    let provider_id = pid(provider);
    let agent_id = agid(agent);
    let account_id = acid(account);
    let runtime_id = rtid(runtime);
    let pool_id = poolid(pool);
    if registry.provider(&provider_id).is_none() {
        registry
            .register_provider(ProviderEntity {
                id: provider_id.clone(),
                display_name: format!("{provider} provider"),
            })
            .unwrap();
    }
    registry
        .register_adapter(AdapterEntity {
            key: AdapterKey::new(provider_id.clone(), aid(adapter), version).unwrap(),
            display_name: format!("{adapter} {version}"),
        })
        .unwrap();
    registry
        .register_agent(AgentEntity {
            id: agent_id.clone(),
            provider_id: provider_id.clone(),
            adapter_id: aid(adapter),
            adapter_version: version.to_owned(),
            display_name: agent.to_owned(),
        })
        .unwrap();
    registry
        .register_account(AccountEntity {
            id: account_id.clone(),
            provider_id: provider_id.clone(),
            auth_mode: AuthMode::NativeCli,
            fault_domain_group: "shared-local".into(),
        })
        .unwrap();
    if registry.pool(&pool_id).is_none() {
        registry
            .register_pool(ResourcePoolEntity {
                id: pool_id.clone(),
                provider_id: Some(provider_id.clone()),
                display_name: pool.to_owned(),
            })
            .unwrap();
    }
    registry.bind_account_pool(&account_id, &pool_id).unwrap();
    registry
        .register_runtime(RuntimeEntity {
            id: runtime_id.clone(),
            provider_id: provider_id.clone(),
            agent_id: agent_id.clone(),
            adapter_id: aid(adapter),
            adapter_version: version.to_owned(),
            account_id: account_id.clone(),
            location: ExecutionLocation::Local,
            resource_pool: Some(pool_id.clone()),
        })
        .unwrap();
    Family {
        identity: AdapterIdentity::new(provider_id, agent_id, aid(adapter), version).unwrap(),
        account: account_id,
        runtime: runtime_id,
        pool: pool_id,
    }
}

fn add_model(
    registry: &mut AgentRegistry,
    family: &Family,
    id: &str,
    display_name: &str,
) -> ModelId {
    let model = ModelId::new(id).unwrap();
    registry
        .register_model(ModelEntity {
            id: model.clone(),
            provider_id: family.identity.provider_id.clone(),
            agent_id: family.identity.agent_id.clone(),
            display_name: display_name.to_owned(),
        })
        .unwrap();
    model
}

fn allowed() -> OperationCapability {
    OperationCapability {
        support: Support::Custom,
        evidence: Evidence::StaticVerified,
        availability: Availability::Available,
        admission: Admission::Allowed,
        detail: None,
    }
}

fn binding() -> CoreExecutionBinding {
    CoreExecutionBinding {
        goal: 1,
        task: 1,
        stage: "build".into(),
        attempt: 1,
        dispatch: "d-codex".into(),
        instance: "e-codex".into(),
        epoch: 1,
        seq: 0,
    }
}

struct CountingAdapter {
    identity: AdapterIdentity,
    descriptor: CapabilityDescriptor,
    calls: Arc<AtomicUsize>,
}

impl CountingAdapter {
    fn new(identity: AdapterIdentity, descriptor: CapabilityDescriptor) -> Self {
        Self {
            identity,
            descriptor,
            calls: Arc::new(AtomicUsize::new(0)),
        }
    }
}

impl UnifiedAdapter for CountingAdapter {
    fn identity(&self) -> &AdapterIdentity {
        &self.identity
    }

    fn capabilities(&self) -> CapabilityDescriptor {
        self.descriptor.clone()
    }

    fn call(&mut self, request: AdapterRequest) -> AdapterResult<AdapterResponse> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        match request {
            AdapterRequest::Capabilities => {
                Ok(AdapterResponse::Capabilities(self.descriptor.clone()))
            }
            AdapterRequest::Health => Ok(AdapterResponse::Health(AdapterHealth {
                availability: Availability::Available,
                connected: true,
                detail: None,
            })),
            other => Err(AdapterError::Unsupported(other.operation())),
        }
    }
}

struct SyntheticDshAdapter {
    identity: AdapterIdentity,
    descriptor: CapabilityDescriptor,
    events: Vec<AdapterEvent>,
}

impl DshAdapter for SyntheticDshAdapter {}

impl UnifiedAdapter for SyntheticDshAdapter {
    fn identity(&self) -> &AdapterIdentity {
        &self.identity
    }

    fn capabilities(&self) -> CapabilityDescriptor {
        self.descriptor.clone()
    }

    fn call(&mut self, request: AdapterRequest) -> AdapterResult<AdapterResponse> {
        match request {
            AdapterRequest::Capabilities => {
                Ok(AdapterResponse::Capabilities(self.descriptor.clone()))
            }
            AdapterRequest::Events => Ok(AdapterResponse::Events(self.events.clone())),
            other => Err(AdapterError::Unsupported(other.operation())),
        }
    }
}

fn synthetic_dsh(identity: AdapterIdentity) -> SyntheticDshAdapter {
    let descriptor = CapabilityDescriptor::new(identity.clone())
        .with(AdapterOperation::Capabilities, allowed())
        .with(AdapterOperation::Events, allowed());
    SyntheticDshAdapter {
        identity,
        descriptor,
        events: Vec::new(),
    }
}

fn catalog() -> crate::native::Catalog {
    crate::native::Catalog {
        runtime_id: "rt-codex".into(),
        epoch: 7,
        models: vec![
            crate::native::ModelSpec {
                id: "model-source-astra".into(),
                model: MODEL.into(),
                display_name: "Astra".into(),
                reasoning_capability: crate::native::ReasoningCapability::Supported,
                supported_reasoning_efforts: vec![
                    crate::native::EffortOption {
                        value: "low".into(),
                        description: "quick".into(),
                    },
                    crate::native::EffortOption {
                        value: "high".into(),
                        description: "deep".into(),
                    },
                ],
                default_reasoning_effort: Some("high".into()),
            },
            crate::native::ModelSpec {
                id: "model-source-legacy".into(),
                model: "legacy-no-effort".into(),
                display_name: "No explicit effort metadata".into(),
                reasoning_capability: crate::native::ReasoningCapability::Unknown,
                supported_reasoning_efforts: vec![],
                default_reasoning_effort: None,
            },
        ],
    }
}

fn codex_setup() -> (AgentRegistry, Family, CodexNativeAdapter) {
    let mut registry = AgentRegistry::new();
    let family = register_family(
        &mut registry,
        "openai",
        "codex-native",
        "m3-compat-1",
        "codex",
        "codex-account",
        "rt-codex",
        "pool-codex",
    );
    let adapter = ok(CodexNativeAdapter::from_catalog(
        family.identity.clone(),
        Some(family.pool.clone()),
        catalog(),
    ));
    (registry, family, adapter)
}

fn baseline() -> continuity::Baseline {
    continuity::Baseline {
        repository: "org/project".into(),
        branch: "work".into(),
        worktree: "w1".into(),
        sha: "a".repeat(40),
    }
}

fn task_spec() -> continuity::Task {
    continuity::Task {
        scope: "module".into(),
        criteria: vec!["code".into()],
        baseline: baseline(),
        sources: vec!["src/lib.rs".into()],
        decisions: vec![],
        risks: vec![],
        tests: vec!["unit".into()],
        deliverables: vec!["binary".into()],
        risk_review: true,
        human: true,
        capability: "rust".into(),
        complexity: 2,
    }
}

fn setup_db() -> Result<Connection> {
    let mut db = Store::open(":memory:".as_ref())?.0;
    db.execute("INSERT INTO projects(name) VALUES('project')", [])?;
    continuity::request(
        &mut db,
        continuity::Request::Create {
            project: 1,
            goal: continuity::Goal {
                objective: "m5".into(),
                scope: "offline".into(),
                constraints: "no live calls".into(),
                criteria: vec!["code".into()],
            },
        },
    )?;
    add_task(&mut db, "task")?;
    Ok(db)
}

fn add_task(db: &mut Connection, logical: &str) -> Result<i64> {
    let value = continuity::request(
        db,
        continuity::Request::Task {
            goal: 1,
            version: 1,
            logical: logical.into(),
            spec: task_spec(),
            dependencies: vec![],
        },
    )?;
    Ok(value["id"].as_i64().unwrap())
}

fn resource(agent: &str, pool: &str) -> continuity::Resource {
    continuity::Resource {
        agent: agent.into(),
        capabilities: vec!["rust".into()],
        availability: continuity::Availability::Available,
        quota: continuity::Availability::Available,
        pool: Some(pool.into()),
        profiles: vec!["offline".into()],
        capacity: 2,
    }
}

fn intent(
    db: &Connection,
    task: i64,
    family: &Family,
    dispatch: &str,
    instance: &str,
) -> Result<continuity::Intent> {
    Ok(continuity::Intent {
        task,
        expected_epoch: 0,
        stage: "build".into(),
        attempt: 1,
        dispatch: dispatch.into(),
        instance: instance.into(),
        agent: family.identity.agent_id.as_str().into(),
        runtime: family.runtime.as_str().into(),
        session: None,
        thread: None,
        request: None,
        turn: None,
        baseline: baseline(),
        candidate: None,
        params_digest: "a".repeat(64),
        permit: format!("permit-{dispatch}"),
        contract_digest: ledger::contract_digest(db, task)?,
        resume_digest: None,
    })
}

fn claim(
    db: &mut Connection,
    task: i64,
    family: &Family,
    dispatch: &str,
    instance: &str,
) -> Result<(continuity::Intent, continuity::Binding)> {
    let i = intent(db, task, family, dispatch, instance)?;
    let expires: i64 = db.query_row("SELECT unixepoch()+600", [], |r| r.get(0))?;
    ledger::register(db, &i, "operator", expires)?;
    let b = ledger::claim(
        db,
        &i,
        &resource(family.identity.agent_id.as_str(), family.pool.as_str()),
        &baseline(),
    )?;
    Ok((i, b))
}

fn core_binding(db: &Connection, dispatch: &str) -> CoreExecutionBinding {
    ok(CoreLink::binding_for_dispatch(db, dispatch))
}

fn core_event(
    family: &Family,
    binding: &CoreExecutionBinding,
    event_id: &str,
    frame: CoreEventFrame,
) -> AdapterEvent {
    AdapterEvent {
        event_id: event_id.into(),
        sequence: None,
        observed_at: None,
        identity: family.identity.clone(),
        runtime_id: family.runtime.clone(),
        account_id: family.account.clone(),
        session_id: None,
        request_id: None,
        thread_id: None,
        turn_id: None,
        kind: "fixture.observation".into(),
        payload: Value::Null,
        evidence_refs: vec![],
        core_claim: Some(CoreEventClaim {
            binding: binding.clone(),
            frame,
        }),
    }
}

fn complete_stop() -> StopEvidence {
    StopEvidence {
        instance: "e-codex".into(),
        process_tree: "tree-proof".into(),
        jobs: "job-proof".into(),
        child_agents: "child-proof".into(),
        remote_runs: "remote-proof".into(),
        other_writers: "writer-proof".into(),
        reconciliation: "receipt-proof".into(),
    }
}

fn ledger_binding(value: &CoreExecutionBinding) -> continuity::Binding {
    continuity::Binding {
        dispatch: value.dispatch.clone(),
        instance: value.instance.clone(),
        epoch: value.epoch,
        seq: value.seq,
    }
}

fn lookup(db: &Connection, dispatch: &str) -> Value {
    ledger::lookup(db, dispatch).unwrap()
}

#[test]
fn registry_keeps_entities_separate_and_models_do_not_create_pools() {
    let mut registry = AgentRegistry::new();
    let family = register_family(
        &mut registry,
        "openai",
        "codex-native",
        "m3-compat-1",
        "codex",
        "codex-account",
        "rt-codex",
        "pool-codex",
    );
    let second_account = acid("codex-account-2");
    registry
        .register_account(AccountEntity {
            id: second_account.clone(),
            provider_id: family.identity.provider_id.clone(),
            auth_mode: AuthMode::OAuthDevice,
            fault_domain_group: "shared-local".into(),
        })
        .unwrap();
    registry.bind_account_pool(&second_account, &family.pool).unwrap();
    let second_runtime = rtid("rt-codex-2");
    registry
        .register_runtime(RuntimeEntity {
            id: second_runtime.clone(),
            provider_id: family.identity.provider_id.clone(),
            agent_id: family.identity.agent_id.clone(),
            adapter_id: family.identity.adapter_id.clone(),
            adapter_version: family.identity.adapter_version.clone(),
            account_id: second_account.clone(),
            location: ExecutionLocation::NativeCloud,
            resource_pool: Some(family.pool.clone()),
        })
        .unwrap();
    assert_eq!(registry.accounts().count(), 2);
    assert_eq!(registry.runtimes().count(), 2);
    assert_eq!(registry.runtime(&family.runtime).unwrap().account_id, family.account);
    assert_eq!(registry.runtime(&second_runtime).unwrap().account_id, second_account);
    assert_eq!(registry.runtime(&second_runtime).unwrap().location, ExecutionLocation::NativeCloud);
    assert_eq!(registry.pools().count(), 1);
    let model = add_model(&mut registry, &family, "gpt-compact", "Compact");
    assert_eq!(registry.model(&model).unwrap().id, model);
    assert_eq!(registry.pools().count(), 1);
    assert!(registry.pool(&PoolId::new("gpt-compact").unwrap()).is_none());
    assert!(registry
        .register_model(ModelEntity {
            id: model.clone(),
            provider_id: family.identity.provider_id.clone(),
            agent_id: family.identity.agent_id.clone(),
            display_name: "duplicate".into(),
        })
        .is_err());
    assert!(registry
        .register_provider(ProviderEntity {
            id: family.identity.provider_id.clone(),
            display_name: "duplicate".into(),
        })
        .is_err());
    let session_id = SessionId::new("session-1").unwrap();
    registry
        .register_session(SessionEntity {
            id: session_id.clone(),
            runtime_id: family.runtime.clone(),
            model_id: Some(model.clone()),
            location: ExecutionLocation::Local,
        })
        .unwrap();
    assert_eq!(registry.session(&session_id).unwrap().runtime_id, family.runtime);
    assert_eq!(registry.session(&session_id).unwrap().model_id, Some(model));
    assert!(registry
        .register_session(SessionEntity {
            id: SessionId::new("session-wrong-location").unwrap(),
            runtime_id: second_runtime.clone(),
            model_id: None,
            location: ExecutionLocation::Local,
        })
        .is_err());
    assert!(registry
        .register_session(SessionEntity {
            id: SessionId::new("session-2").unwrap(),
            runtime_id: family.runtime.clone(),
            model_id: None,
            location: ExecutionLocation::Local,
        })
        .is_ok());
}

#[test]
fn capability_defaults_unknown_and_admission_is_not_inferred() {
    let mut registry = AgentRegistry::new();
    let family = register_family(
        &mut registry,
        "openai",
        "codex-native",
        "m3-compat-1",
        "codex",
        "codex-account",
        "rt-codex",
        "pool-codex",
    );
    let descriptor = CapabilityDescriptor::new(family.identity.clone());
    assert_eq!(descriptor.get(AdapterOperation::Start).support, Support::Unknown);
    assert_eq!(descriptor.get(AdapterOperation::Start).availability, Availability::Unknown);
    assert_eq!(
        descriptor.gate(AdapterOperation::Start),
        Err(AdapterError::UnknownCapability(AdapterOperation::Start))
    );
    // A supported operation with sufficient evidence is still not admitted.
    let supported = CapabilityDescriptor::new(family.identity.clone()).with(
        AdapterOperation::Start,
        OperationCapability {
            support: Support::Native,
            evidence: Evidence::RuntimeVerified,
            availability: Availability::Available,
            admission: Admission::Pending,
            detail: None,
        },
    );
    assert_eq!(
        supported.gate(AdapterOperation::Start),
        Err(AdapterError::AdmissionRequired(
            AdapterOperation::Start,
            Admission::Pending
        ))
    );
    let adapter = CountingAdapter::new(family.identity.clone(), descriptor);
    let calls = adapter.calls.clone();
    let mut hub = AdapterHub::new(registry);
    hub.register_adapter(Box::new(adapter)).unwrap();
    assert!(matches!(
        hub.invoke(&family.identity, AdapterRequest::Start(start_request(&family))),
        Err(AdapterError::UnknownCapability(AdapterOperation::Start))
    ));
    assert_eq!(calls.load(Ordering::SeqCst), 0);
}

fn start_request(family: &Family) -> StartRequest {
    StartRequest {
        binding: binding(),
        runtime_id: family.runtime.clone(),
        account_id: family.account.clone(),
        session_id: SessionId::from_i64(1).unwrap(),
        request_id: REQUEST_ID.into(),
        model_id: ModelId::new(MODEL).unwrap(),
        requested_effort: Some("high".into()),
        prompt: "hello".into(),
        catalog_epoch: Some(7),
    }
}

#[test]
fn hub_rejects_unsupported_ops_without_calling_adapter() {
    let mut registry = AgentRegistry::new();
    let family = register_family(
        &mut registry,
        "openai",
        "codex-native",
        "m3-compat-1",
        "codex",
        "codex-account",
        "rt-codex",
        "pool-codex",
    );
    let descriptor = CapabilityDescriptor::new(family.identity.clone())
        .with(AdapterOperation::Capabilities, allowed())
        .with(
            AdapterOperation::Start,
            OperationCapability {
                support: Support::Unsupported,
                evidence: Evidence::Unverified,
                availability: Availability::Available,
                admission: Admission::Restricted,
                detail: None,
            },
        );
    let adapter = CountingAdapter::new(family.identity.clone(), descriptor);
    let calls = adapter.calls.clone();
    let mut hub = AdapterHub::new(registry);
    hub.register_adapter(Box::new(adapter)).unwrap();
    assert!(matches!(
        hub.invoke(&family.identity, AdapterRequest::Start(start_request(&family))),
        Err(AdapterError::Unsupported(AdapterOperation::Start))
    ));
    assert_eq!(calls.load(Ordering::SeqCst), 0);
    let caps = ok(hub.invoke(&family.identity, AdapterRequest::Capabilities));
    assert!(matches!(caps, AdapterResponse::Capabilities(_)));
    // The host returns the validated descriptor without entering call().
    assert_eq!(calls.load(Ordering::SeqCst), 0);
}

#[test]
fn codex_adapter_projects_dynamic_models_request_and_event_v1() -> Result<()> {
    let (registry, family, adapter) = codex_setup();
    let mut hub = AdapterHub::new(registry.clone());
    hub.register_codex_snapshot(adapter.clone()).unwrap();
    let descriptor = ok(hub.descriptor(&family.identity));
    assert_eq!(descriptor.get(AdapterOperation::Capabilities).admission, Admission::Allowed);
    assert_eq!(descriptor.get(AdapterOperation::Start).admission, Admission::Restricted);
    assert_eq!(descriptor.get(AdapterOperation::Approval).admission, Admission::Blocked);
    assert_eq!(descriptor.get(AdapterOperation::Quota).availability, Availability::Unknown);
    assert_eq!(descriptor.get(AdapterOperation::Approval).availability, Availability::Available);
    let models = ok(hub.invoke(&family.identity, AdapterRequest::ModelDiscovery));
    let AdapterResponse::Models(models) = models else {
        return Err("expected model list".into());
    };
    assert_eq!(models.len(), 2);
    assert_eq!(models[0].identity.as_str(), MODEL);
    assert_eq!(models[0].source_id, "model-source-astra");
    assert_eq!(models[0].reasoning, ReasoningCapability::Supported);
    assert_eq!(models[0].supported_reasoning_efforts.len(), 2);
    assert_eq!(models[0].default_reasoning_effort.as_deref(), Some("high"));
    assert_eq!(models[1].reasoning, ReasoningCapability::Unknown);
    assert!(matches!(
        hub.invoke(&family.identity, AdapterRequest::Start(start_request(&family))),
        Err(AdapterError::AdmissionRequired(
            AdapterOperation::Start,
            Admission::Restricted
        ))
    ));

    // This projection is pure: the test constructs the unified request and
    // existing M3 request either way and never invokes `Core::execute`.
    let request = start_request(&family);
    let native = adapter.to_runtime_request(&request)?;
    assert_eq!(native.runtime_id, "rt-codex");
    assert_eq!(native.catalog_epoch, 7);
    assert_eq!(native.request_id, REQUEST_ID);
    assert_eq!(native.session, 1);
    assert_eq!(native.model, MODEL);
    assert_eq!(native.effort.as_deref(), Some("high"));
    assert_eq!(native.prompt, "hello");
    let back = adapter.from_runtime_request(&native, request.binding.clone(), family.account.clone())?;
    assert_eq!(back.runtime_id, request.runtime_id);
    assert_eq!(back.catalog_epoch, request.catalog_epoch);
    assert_eq!(back.request_id, request.request_id);
    assert_eq!(back.session_id, request.session_id);
    assert_eq!(back.model_id, request.model_id);
    assert_eq!(back.requested_effort, request.requested_effort);
    assert_eq!(back.prompt, request.prompt);

    let envelope = json!({
        "version": 1,
        "runtimeId": "rt-codex",
        "seq": 3,
        "kind": "turn.unknown",
        "sessionId": 1,
        "requestId": REQUEST_ID,
        "threadId": "thread-1",
        "turnId": null,
        "data": {"redacted": true}
    });
    let event = adapter.runtime_event_v1(family.account.clone(), &envelope)?;
    assert_eq!(event.event_id, "rt-codex:3");
    assert_eq!(event.identity, family.identity);
    assert_eq!(event.kind, "turn.unknown");
    assert_eq!(event.request_id.as_deref(), Some(REQUEST_ID));
    assert_eq!(event.session_id, Some(SessionId::from_i64(1)?));
    assert_eq!(event.thread_id.as_deref(), Some("thread-1"));
    assert_eq!(event.turn_id, None);
    assert_eq!(event.payload, json!({"redacted": true}));
    assert!(event.core_claim.is_none());
    assert!(adapter
        .runtime_event_v1(family.account.clone(), &json!({"version": 2}))
        .is_err());
    let mut events = crate::events::Events::new("rt-codex".into(), |_| {});
    events.scope(1, REQUEST_ID);
    events.thread = Some("thread-1".into());
    events.turn = Some("turn-1".into());
    let execution = adapter.execution_identity_from_events(&events)?.unwrap();
    assert_eq!(execution.runtime_id, family.runtime);
    assert_eq!(execution.session_id, SessionId::from_i64(1)?);
    assert_eq!(execution.request_id, REQUEST_ID);
    assert_eq!(execution.thread_id, "thread-1");
    assert_eq!(execution.turn_id, "turn-1");
    let mut stop = crate::stop::Stop::default();
    assert_eq!(CodexNativeAdapter::stop_state(&stop, true), StopState::StopUnknown);
    stop.requested = true;
    stop.terminated = true;
    assert_eq!(CodexNativeAdapter::stop_state(&stop, true), StopState::StopConfirmed);
    assert_eq!(CodexNativeAdapter::stop_state(&stop, false), StopState::StopUnknown);
    Ok(())
}

#[test]
fn codex_blocked_access_is_not_reported_available() {
    let (_, family, _) = codex_setup();
    let mut adapter = ok(CodexNativeAdapter::new(
        family.identity.clone(),
        Some(family.pool.clone()),
        CodexSnapshot {
            connected: true,
            access_blocked: true,
            access_warning: Some("blocked by policy".into()),
            catalog: Some(catalog()),
        },
    ));
    let descriptor = adapter.capabilities();
    assert_eq!(
        descriptor.get(AdapterOperation::Start).availability,
        Availability::Unavailable
    );
    let health = match adapter.call(AdapterRequest::Health).unwrap() {
        AdapterResponse::Health(value) => value,
        _ => return,
    };
    assert_eq!(health.availability, Availability::Unavailable);
    assert!(health.detail.unwrap().contains("blocked"));
}

#[test]
fn dsh_placeholder_and_synthetic_extension_are_explicit() {
    let mut registry = AgentRegistry::new();
    let family = register_family(
        &mut registry,
        "deepseek-harness-synthetic",
        "dsh-synthetic-fixture",
        "fixture-1",
        "dsh-fixture",
        "dsh-account",
        "dsh-runtime",
        "dsh-pool",
    );
    let placeholder = DshNotAdmitted::new(family.identity.clone());
    let descriptor = placeholder.capabilities();
    assert_eq!(descriptor.get(AdapterOperation::Capabilities).admission, Admission::Allowed);
    for op in ALL_OPERATIONS {
        if op != AdapterOperation::Capabilities {
            assert_eq!(descriptor.get(op).support, Support::Unknown);
        }
    }
    let mut hub = AdapterHub::new(registry);
    hub.register_adapter(Box::new(placeholder)).unwrap();
    assert!(matches!(
        hub.invoke(&family.identity, AdapterRequest::Health),
        Err(AdapterError::UnknownCapability(AdapterOperation::Health))
    ));
    assert!(matches!(
        hub.invoke(&family.identity, AdapterRequest::Capabilities),
        Ok(AdapterResponse::Capabilities(_))
    ));
    assert_eq!(placeholder_descriptor_is_honest(&mut hub, &family), true);
    let mut registry = AgentRegistry::new();
    let family = register_family(
        &mut registry,
        "deepseek-harness-synthetic",
        "dsh-fixture-extension",
        "fixture-1",
        "dsh-fixture-extension",
        "dsh-account-2",
        "dsh-runtime-2",
        "dsh-pool-2",
    );
    let mut hub2 = AdapterHub::new(registry);
    hub2.register_event_fixture(Box::new(synthetic_dsh(family.identity.clone()))).unwrap();
    assert!(matches!(
        hub2.invoke(&family.identity, AdapterRequest::Events),
        Ok(AdapterResponse::Events(_))
    ));
    assert!(matches!(
        hub2.invoke(&family.identity, AdapterRequest::Start(start_request(&family))),
        Err(AdapterError::UnknownCapability(AdapterOperation::Start))
    ));
}

fn placeholder_descriptor_is_honest(hub: &mut AdapterHub, family: &Family) -> bool {
    matches!(
        hub.invoke(&family.identity, AdapterRequest::Capabilities),
        Ok(AdapterResponse::Capabilities(descriptor))
            if descriptor.get(AdapterOperation::Start).support == Support::Unknown
    )
}

#[test]
fn scheduler_input_is_minimal_deterministic_and_never_dispatches() {
    let mut registry = AgentRegistry::new();
    let family = register_family(
        &mut registry,
        "openai",
        "codex-native",
        "m3-compat-1",
        "codex",
        "codex-account",
        "rt-codex",
        "pool-codex",
    );
    let task_requirements = TaskRequirements {
        capability: "rust".into(),
        complexity: 2,
        execution_profile: "offline".into(),
        quota_required: true,
    };
    let good = SchedulerInput {
        agent_id: family.identity.agent_id.clone(),
        runtime_id: family.runtime.clone(),
        account_id: family.account.clone(),
        agent_availability: Availability::Available,
        capability_eligibility: CapabilityEligibility::Eligible,
        resource_pool: Some(family.pool.clone()),
        resource_state: ResourceState {
            availability: Availability::Available,
            quota: Availability::Available,
            capacity: Some(2),
            detail: None,
        },
        execution_profile: "offline".into(),
        task_requirements: task_requirements.clone(),
        admission_state: Admission::Allowed,
        blocker_reason: None,
    };
    let decision = evaluate(&registry, &good);
    assert!(decision.eligible);
    assert!(decision.blockers.is_empty());
    assert!(!decision.automatic_dispatch);
    let mut unknown = good.clone();
    unknown.admission_state = Admission::Pending;
    let decision = evaluate(&registry, &unknown);
    assert!(!decision.eligible);
    assert!(decision.blockers.contains(&BlockerReason::AdmissionPending));
    assert!(!decision.automatic_dispatch);
    let mut unknown_quota = good.clone();
    unknown_quota.resource_state.quota = Availability::Unknown;
    let decision = evaluate(&registry, &unknown_quota);
    assert!(decision.blockers.contains(&BlockerReason::ResourceQuotaUnknown));
    let mut missing_pool = good.clone();
    missing_pool.resource_pool = None;
    assert!(evaluate(&registry, &missing_pool)
        .blockers
        .contains(&BlockerReason::ResourcePoolMissing));
    // Stable list order and no hidden ranking or time-dependent choice.
    assert_eq!(evaluate(&registry, &unknown).blockers, evaluate(&registry, &unknown).blockers);
    assert_eq!(registry.runtime(&family.runtime).unwrap().resource_pool.as_ref(), Some(&family.pool));
}

#[test]
fn scheduler_from_m4_resource_maps_unknown_quota_and_admission() -> Result<()> {
    let mut registry = AgentRegistry::new();
    let family = register_family(
        &mut registry,
        "openai",
        "codex-native",
        "m3-compat-1",
        "codex",
        "codex-account",
        "rt-codex",
        "pool-codex",
    );
    let descriptor = CapabilityDescriptor::new(family.identity.clone()).with(
        AdapterOperation::Start,
        OperationCapability {
            support: Support::Native,
            evidence: Evidence::StaticVerified,
            availability: Availability::Available,
            admission: Admission::Allowed,
            detail: None,
        },
    );
    let spec = task_spec();
    let res = resource("codex", "pool-codex");
    let input = from_m4_resource(
        &registry,
        &descriptor,
        &family.runtime,
        &res,
        &spec,
        "offline",
    )?;
    assert_eq!(input.agent_id, family.identity.agent_id);
    assert_eq!(input.runtime_id, family.runtime);
    assert_eq!(input.resource_pool, Some(family.pool.clone()));
    assert_eq!(input.capability_eligibility, CapabilityEligibility::Eligible);
    assert!(evaluate(&registry, &input).eligible);
    let mut unknown = res.clone();
    unknown.quota = continuity::Availability::Unknown;
    let input = from_m4_resource(&registry, &descriptor, &family.runtime, &unknown, &spec, "offline")?;
    assert!(evaluate(&registry, &input)
        .blockers
        .contains(&BlockerReason::ResourceQuotaUnknown));
    Ok(())
}

#[test]
fn two_adapters_have_isolated_identity_and_core_event_keys() -> Result<()> {
    let mut registry = AgentRegistry::new();
    let codex = register_family(
        &mut registry,
        "openai",
        "codex-native",
        "m3-compat-1",
        "codex",
        "codex-account",
        "rt-codex",
        "pool-codex",
    );
    let dsh = register_family(
        &mut registry,
        "deepseek-harness-synthetic",
        "dsh-synthetic-fixture",
        "fixture-1",
        "dsh-fixture",
        "dsh-account",
        "rt-dsh",
        "pool-dsh",
    );
    let (_, _, codex_adapter) = codex_setup();
    let mut hub = AdapterHub::new(registry.clone());
    hub.register_codex_snapshot(codex_adapter).unwrap();
    hub.register_adapter(Box::new(synthetic_dsh(dsh.identity.clone()))).unwrap();
    assert_eq!(hub.identities().count(), 2);
    let caps_codex = ok(hub.invoke(&codex.identity, AdapterRequest::Capabilities));
    let caps_dsh = ok(hub.invoke(&dsh.identity, AdapterRequest::Capabilities));
    assert!(matches!(caps_codex, AdapterResponse::Capabilities(ref d) if d.identity == codex.identity));
    assert!(matches!(caps_dsh, AdapterResponse::Capabilities(ref d) if d.identity == dsh.identity));

    let mut db = setup_db()?;
    let second_task = add_task(&mut db, "other")?;
    claim(&mut db, 1, &codex, "d-codex", "e-codex")?;
    claim(&mut db, second_task, &dsh, "d-dsh", "e-dsh")?;
    let b1 = core_binding(&db, "d-codex");
    let b2 = core_binding(&db, "d-dsh");
    let e1 = core_event(&codex, &b1, "same-native-id", CoreEventFrame::Started);
    let e2 = core_event(&dsh, &b2, "same-native-id", CoreEventFrame::Started);
    assert_ne!(e1.core_event_key()?, e2.core_event_key()?);
    assert!(CoreLink::ingest(&mut db, &registry, &e1)?.eq(&CoreIngest::Applied { binding_after: core_binding(&db, "d-codex") }));
    assert!(CoreLink::ingest(&mut db, &registry, &e2)?.eq(&CoreIngest::Applied { binding_after: core_binding(&db, "d-dsh") }));
    assert_eq!(lookup(&db, "d-codex")["execution"], "RUNNING");
    assert_eq!(lookup(&db, "d-dsh")["execution"], "RUNNING");
    let keys: i64 = db.query_row(
        "SELECT count(DISTINCT event) FROM journal WHERE event LIKE 'adapter:%'",
        [],
        |r| r.get(0),
    )?;
    assert_eq!(keys, 2);
    // A DSH identity cannot address the Codex Dispatch even with the same native id.
    let wrong = core_event(&dsh, &core_binding(&db, "d-codex"), "wrong-adapter", CoreEventFrame::Unknown);
    assert!(matches!(
        CoreLink::ingest(&mut db, &registry, &wrong),
        Err(AdapterError::IdentityMismatch(_))
    ));
    assert_eq!(lookup(&db, "d-codex")["execution"], "RUNNING");
    let mut forged_binding = core_binding(&db, "d-codex");
    forged_binding.task = 99;
    let forged = core_event(
        &codex,
        &forged_binding,
        "forged-binding",
        CoreEventFrame::Unknown,
    );
    assert!(matches!(
        CoreLink::ingest(&mut db, &registry, &forged),
        Err(AdapterError::IdentityMismatch(_))
    ));
    assert_eq!(lookup(&db, "d-codex")["execution"], "RUNNING");
    Ok(())
}

#[test]
fn adapter_hub_operations_do_not_change_core_ownership() -> Result<()> {
    let (registry, family, adapter) = codex_setup();
    let mut hub = AdapterHub::new(registry.clone());
    hub.register_codex_snapshot(adapter).unwrap();
    let mut db = setup_db()?;
    claim(&mut db, 1, &family, "d-codex", "e-codex")?;
    let before = (
        lookup(&db, "d-codex")["ownership"].clone(),
        db.query_row("SELECT count(*) FROM attempts", [], |r| r.get::<_, i64>(0))?,
        db.query_row("SELECT epoch FROM tasks WHERE id=1", [], |r| r.get::<_, i64>(0))?,
    );
    let _ = hub.invoke(&family.identity, AdapterRequest::Capabilities)?;
    let _ = hub.invoke(&family.identity, AdapterRequest::Health)?;
    let _ = hub.invoke(&family.identity, AdapterRequest::ModelDiscovery)?;
    let after = (
        lookup(&db, "d-codex")["ownership"].clone(),
        db.query_row("SELECT count(*) FROM attempts", [], |r| r.get::<_, i64>(0))?,
        db.query_row("SELECT epoch FROM tasks WHERE id=1", [], |r| r.get::<_, i64>(0))?,
    );
    assert_eq!(before, after);
    assert_eq!(after.0, "HELD");
    assert_eq!(after.1, 1);
    assert_eq!(after.2, 1);
    let b = core_binding(&db, "d-codex");
    let event = core_event(&family, &b, "started", CoreEventFrame::Started);
    CoreLink::ingest(&mut db, &registry, &event)?;
    assert_eq!(lookup(&db, "d-codex")["ownership"], "HELD");
    assert_eq!(lookup(&db, "d-codex")["execution"], "RUNNING");
    Ok(())
}

#[test]
fn incomplete_stop_and_terminal_without_proof_keep_ownership_frozen() -> Result<()> {
    let mut registry = AgentRegistry::new();
    let family = register_family(
        &mut registry,
        "openai",
        "codex-native",
        "m3-compat-1",
        "codex",
        "codex-account",
        "rt-codex",
        "pool-codex",
    );
    let mut db = setup_db()?;
    claim(&mut db, 1, &family, "d-codex", "e-codex")?;
    let started = core_event(&family, &core_binding(&db, "d-codex"), "started", CoreEventFrame::Started);
    CoreLink::ingest(&mut db, &registry, &started)?;
    let mut partial = complete_stop();
    partial.remote_runs.clear();
    let event = core_event(
        &family,
        &core_binding(&db, "d-codex"),
        "partial-stop",
        CoreEventFrame::Reconciled {
            outcome: TerminalOutcome::Succeeded,
            stop: partial,
        },
    );
    assert_eq!(
        CoreLink::ingest(&mut db, &registry, &event),
        Err(AdapterError::IncompleteStopEvidence)
    );
    let after = lookup(&db, "d-codex");
    assert_eq!(after["ownership"], "HELD");
    assert_eq!(after["stop"], "STOP_UNKNOWN");
    assert!(after["proof"].is_null());
    assert_eq!(after["execution"], "RUNNING");
    let terminal = core_event(
        &family,
        &core_binding(&db, "d-codex"),
        "terminal-no-proof",
        CoreEventFrame::Terminal { outcome: TerminalOutcome::Succeeded },
    );
    CoreLink::ingest(&mut db, &registry, &terminal)?;
    let after = lookup(&db, "d-codex");
    assert_eq!(after["execution"], "SUCCEEDED");
    assert_eq!(after["stop"], "STOP_UNKNOWN");
    assert_eq!(after["ownership"], "RELEASE_PENDING");
    let nb = core_binding(&db, "d-codex");
    assert!(ledger::release(&mut db, &ledger_binding(&nb), "no-proof").is_err());
    assert_eq!(lookup(&db, "d-codex")["ownership"], "RELEASE_PENDING");
    Ok(())
}

#[test]
fn duplicate_event_is_rejected_and_old_instance_only_archives() -> Result<()> {
    let mut registry = AgentRegistry::new();
    let family = register_family(
        &mut registry,
        "openai",
        "codex-native",
        "m3-compat-1",
        "codex",
        "codex-account",
        "rt-codex",
        "pool-codex",
    );
    let mut db = setup_db()?;
    claim(&mut db, 1, &family, "d-codex", "e-codex")?;
    let started = core_event(&family, &core_binding(&db, "d-codex"), "started", CoreEventFrame::Started);
    CoreLink::ingest(&mut db, &registry, &started)?;
    assert_eq!(
        CoreLink::ingest(&mut db, &registry, &started),
        Err(AdapterError::DuplicateEvent)
    );
    assert_eq!(lookup(&db, "d-codex")["execution"], "RUNNING");
    let mut old = core_binding(&db, "d-codex");
    old.instance = "old-instance".into();
    let old_event = core_event(
        &family,
        &old,
        "old-instance-terminal",
        CoreEventFrame::Terminal { outcome: TerminalOutcome::Failed },
    );
    let status = CoreLink::ingest(&mut db, &registry, &old_event)?;
    assert!(matches!(status, CoreIngest::Archived { conflict: false, .. }));
    let after = lookup(&db, "d-codex");
    assert_eq!(after["execution"], "RUNNING");
    assert_eq!(after["ownership"], "HELD");
    let late: i64 = db.query_row(
        "SELECT count(*) FROM journal WHERE kind='late' AND dispatch='d-codex'",
        [],
        |r| r.get(0),
    )?;
    assert_eq!(late, 1);
    Ok(())
}

#[test]
fn unknown_start_keeps_owner_and_revoked_permit_blocks_start() -> Result<()> {
    let mut registry = AgentRegistry::new();
    let family = register_family(
        &mut registry,
        "openai",
        "codex-native",
        "m3-compat-1",
        "codex",
        "codex-account",
        "rt-codex",
        "pool-codex",
    );
    let mut db = setup_db()?;
    let (intent, _) = claim(&mut db, 1, &family, "d-codex", "e-codex")?;
    let mut unknown = core_event(
        &family,
        &core_binding(&db, "d-codex"),
        "launch-unknown",
        CoreEventFrame::Unknown,
    );
    CoreLink::ingest(&mut db, &registry, &unknown)?;
    let after = lookup(&db, "d-codex");
    assert_eq!(after["execution"], "UNKNOWN");
    assert_eq!(after["ownership"], "HELD");
    let stalled_binding = ledger_binding(&core_binding(&db, "d-codex"));
    assert!(ledger::release(&mut db, &stalled_binding, "unknown").is_err());
    assert_eq!(db.query_row("SELECT count(*) FROM attempts", [], |r| r.get::<_, i64>(0))?, 1);

    let second_task = add_task(&mut db, "revoked")?;
    let (second_intent, _) = claim(&mut db, second_task, &family, "d-revoked", "e-revoked")?;
    ledger::revoke(&db, &second_intent.permit)?;
    unknown = core_event(
        &family,
        &core_binding(&db, "d-revoked"),
        "started-after-revoke",
        CoreEventFrame::Started,
    );
    assert_eq!(
        CoreLink::ingest(&mut db, &registry, &unknown),
        Err(AdapterError::AuthorizationDenied)
    );
    assert_eq!(lookup(&db, "d-revoked")["execution"], "NOT_STARTED");
    assert_eq!(lookup(&db, "d-revoked")["ownership"], "HELD");
    let _ = intent;
    Ok(())
}

#[test]
fn linked_checkpoint_digest_is_read_back_from_core() -> Result<()> {
    let mut registry = AgentRegistry::new();
    let family = register_family(
        &mut registry,
        "openai",
        "codex-native",
        "m3-compat-1",
        "codex",
        "codex-account",
        "rt-codex",
        "pool-codex",
    );
    let mut db = setup_db()?;
    let (_, _) = claim(&mut db, 1, &family, "d-codex", "e-codex")?;
    let started = core_event(&family, &core_binding(&db, "d-codex"), "started", CoreEventFrame::Started);
    CoreLink::ingest(&mut db, &registry, &started)?;
    let stop = core_event(
        &family,
        &core_binding(&db, "d-codex"),
        "stop",
        CoreEventFrame::Reconciled {
            outcome: TerminalOutcome::Succeeded,
            stop: complete_stop(),
        },
    );
    CoreLink::ingest(&mut db, &registry, &stop)?;
    let artifact = continuity::checkpoint::deposit(&db, b"release")?;
    let work = continuity::Work {
        output: Some("b".repeat(40)),
        done: vec!["code".into()],
        remaining: vec![],
        blockers: vec![],
        files: vec!["src/lib.rs".into()],
        patch: None,
        evidence: "report".into(),
        artifacts: BTreeMap::from([("binary".into(), artifact)]),
        tests: BTreeMap::new(),
        recipient: family.identity.agent_id.as_str().into(),
        access: "offline".into(),
    };
    let current = core_binding(&db, "d-codex");
    let digest = continuity::checkpoint::save(&mut db, &ledger_binding(&current), 0, work)?;
    let reference = CoreLink::checkpoint_for_dispatch(&db, "d-codex")?.unwrap();
    assert_eq!(reference.digest, digest);
    assert_eq!(reference.kind, CheckpointKind::Engineering);
    let receipt = CoreLink::receipt(&db, "d-codex")?;
    assert_eq!(receipt.execution, ExecutionState::Succeeded);
    assert_eq!(receipt.stop, StopState::StopConfirmed);
    assert_eq!(receipt.checkpoint.unwrap().digest, digest);
    assert_eq!(receipt.binding.dispatch, "d-codex");
    Ok(())
}

#[test]
fn duplicate_dispatch_does_not_mint_another_attempt_or_owner() -> Result<()> {
    let mut registry = AgentRegistry::new();
    let family = register_family(
        &mut registry,
        "openai",
        "codex-native",
        "m3-compat-1",
        "codex",
        "codex-account",
        "rt-codex",
        "pool-codex",
    );
    let mut db = setup_db()?;
    claim(&mut db, 1, &family, "d-codex", "e-codex")?;
    let original_epoch: i64 = db.query_row("SELECT epoch FROM tasks WHERE id=1", [], |r| r.get(0))?;
    let original = intent(&db, 1, &family, "d-codex", "e-codex")?;
    assert!(ledger::claim(
        &mut db,
        &original,
        &resource("codex", "pool-codex"),
        &baseline(),
    )
    .is_err());
    assert_eq!(db.query_row("SELECT count(*) FROM attempts", [], |r| r.get::<_, i64>(0))?, 1);
    assert_eq!(db.query_row("SELECT epoch FROM tasks WHERE id=1", [], |r| r.get::<_, i64>(0))?, original_epoch);
    assert_eq!(lookup(&db, "d-codex")["ownership"], "HELD");

    let changed = intent(&db, 1, &family, "d-codex", "e-different")?;
    assert!(ledger::claim(
        &mut db,
        &changed,
        &resource("codex", "pool-codex"),
        &baseline(),
    )
    .is_err());
    assert_eq!(lookup(&db, "d-codex")["conflict"], 1);
    assert_eq!(lookup(&db, "d-codex")["ownership"], "HELD");
    assert_eq!(db.query_row("SELECT count(*) FROM attempts", [], |r| r.get::<_, i64>(0))?, 1);
    Ok(())
}

#[test]
fn targeted_runtime_local_ids_are_independent_in_the_m4_journal() -> Result<()> {
    let (mut registry, first, _) = codex_setup();
    let second = Family {
        runtime: rtid("rt-second"),
        identity: first.identity.clone(),
        account: first.account.clone(),
        pool: first.pool.clone(),
    };
    registry.register_runtime(RuntimeEntity {
        id: second.runtime.clone(),
        ..registry.runtime(&first.runtime).unwrap().clone()
    })?;
    let mut db = setup_db()?;
    let task = add_task(&mut db, "parallel")?;
    claim(&mut db, 1, &first, "d1", "i1")?;
    claim(&mut db, task, &second, "d2", "i2")?;
    let a = core_event(&first, &core_binding(&db, "d1"), "native:1", CoreEventFrame::Started);
    let b = core_event(&second, &core_binding(&db, "d2"), "native:1", CoreEventFrame::Started);
    for event in [&a, &b] {
        assert!(matches!(CoreLink::ingest(&mut db, &registry, event)?, CoreIngest::Applied { .. }));
    }
    assert_ne!(a.core_event_key()?, b.core_event_key()?);
    for (event, dispatch) in [(&a, "d1"), (&b, "d2")] {
        let before = lookup(&db, dispatch);
        assert_eq!(before["execution"], "RUNNING");
        assert_eq!(before["conflict"], 0);
        assert_eq!(CoreLink::ingest(&mut db, &registry, event), Err(AdapterError::DuplicateEvent));
        assert_eq!(lookup(&db, dispatch), before);
    }
    Ok(())
}

#[test]
fn targeted_scheduler_rejects_another_registered_pool() -> Result<()> {
    let (mut registry, family, _) = codex_setup();
    let other = register_family(
        &mut registry, "openai", "other", "v1", "other", "other-account", "rt-other", "other-pool",
    );
    let descriptor = CapabilityDescriptor::new(family.identity.clone())
        .with(AdapterOperation::Start, allowed());
    let wrong = resource(family.identity.agent_id.as_str(), other.pool.as_str());
    assert!(matches!(
        from_m4_resource(&registry, &descriptor, &family.runtime, &wrong, &task_spec(), "offline"),
        Err(AdapterError::IdentityMismatch(_))
    ));
    Ok(())
}

#[test]
fn targeted_host_denies_self_authorized_adapter_before_call() -> Result<()> {
    let (registry, family, _) = codex_setup();
    let mut descriptor = CapabilityDescriptor::new(family.identity.clone());
    for op in ALL_OPERATIONS {
        descriptor = descriptor.with(op, OperationCapability {
            evidence: Evidence::RuntimeVerified,
            ..allowed()
        });
    }
    let adapter = CountingAdapter::new(family.identity.clone(), descriptor);
    let calls = adapter.calls.clone();
    let mut hub = AdapterHub::new(registry);
    hub.register_adapter(Box::new(adapter))?;
    let handle = RunHandle {
        binding: binding(), runtime_id: family.runtime.clone(), session_id: None,
    };
    for request in [
        AdapterRequest::Start(start_request(&family)),
        AdapterRequest::Resume(start_request(&family)),
        AdapterRequest::RuntimeLifecycle(RuntimeLifecycleRequest {
            runtime_id: family.runtime.clone(), connect: true,
        }),
        AdapterRequest::Approval(ApprovalRequest {
            binding: binding(), request_id: REQUEST_ID.into(), action: "write".into(), expires_at: None,
        }),
        AdapterRequest::Cancel(handle.clone()),
        AdapterRequest::Checkpoint(handle.clone()),
        AdapterRequest::Receipt(handle.clone()),
        AdapterRequest::Status(handle.clone()),
        AdapterRequest::VerifyStop(handle),
        AdapterRequest::Reconcile(ReconcileRequest { dispatch: binding().dispatch }),
        AdapterRequest::SessionCreate(SessionCreateRequest {
            runtime_id: family.runtime.clone(), account_id: family.account.clone(),
            model_id: None, project: None, title: None,
        }),
        AdapterRequest::Quota,
        AdapterRequest::Health,
        AdapterRequest::ModelDiscovery,
        AdapterRequest::Events,
    ] {
        let result = hub.invoke(&family.identity, request);
        assert_eq!(calls.load(Ordering::SeqCst), 0);
        assert_eq!(result, Err(AdapterError::AuthorizationDenied));
    }
    Ok(())
}

#[test]
fn targeted_legacy_replay_is_scoped_to_its_verified_runtime() -> Result<()> {
    let (mut registry, first, _) = codex_setup();
    let second = Family {
        runtime: rtid("rt-after-upgrade"),
        identity: first.identity.clone(),
        account: first.account.clone(),
        pool: first.pool.clone(),
    };
    registry.register_runtime(RuntimeEntity {
        id: second.runtime.clone(),
        ..registry.runtime(&first.runtime).unwrap().clone()
    })?;
    let mut db = setup_db()?;
    let task = add_task(&mut db, "other")?;
    let (_, original) = claim(&mut db, 1, &first, "old", "i1")?;
    claim(&mut db, task, &second, "new", "i2")?;
    let a = core_event(&first, &core_binding(&db, "old"), "n:1", CoreEventFrame::Started);
    let b = core_event(&second, &core_binding(&db, "new"), "n:1", CoreEventFrame::Started);
    // Seed the original wire format independently of the v2 implementation.
    let key = "adapter:openai:codex:codex-native@m3-compat-1:n:1";
    ledger::observe(&mut db, &original, key, continuity::Observation::Started)?;
    let before = lookup(&db, "old");
    assert_eq!(CoreLink::ingest(&mut db, &registry, &a), Err(AdapterError::DuplicateEvent));
    assert!(matches!(CoreLink::ingest(&mut db, &registry, &b)?, CoreIngest::Applied { .. }));
    assert_eq!(lookup(&db, "old"), before);
    assert_eq!(lookup(&db, "new")["conflict"], 0);
    let conflict = core_event(&first, &core_binding(&db, "old"), "n:1", CoreEventFrame::Unknown);
    assert_eq!(CoreLink::ingest(&mut db, &registry, &conflict), Err(AdapterError::DuplicateEvent));
    assert_eq!(lookup(&db, "old")["conflict"], 1);
    assert_eq!(lookup(&db, "new")["conflict"], 0);
    Ok(())
}

#[test]
fn targeted_shared_pool_requires_account_membership_and_runtime_binding() -> Result<()> {
    let (mut registry, first, _) = codex_setup();
    let second = acid("second");
    registry.register_account(AccountEntity {
        id: second.clone(),
        ..registry.account(&first.account).unwrap().clone()
    })?;
    let runtime = RuntimeEntity {
        id: rtid("second"),
        account_id: second.clone(),
        ..registry.runtime(&first.runtime).unwrap().clone()
    };
    assert!(matches!(
        registry.register_runtime(runtime.clone()),
        Err(AdapterError::IdentityMismatch(_))
    ));
    registry.bind_account_pool(&second, &first.pool)?;
    registry.register_runtime(runtime.clone())?;
    let descriptor = CapabilityDescriptor::new(first.identity.clone())
        .with(AdapterOperation::Start, allowed());
    let res = resource("codex", first.pool.as_str());
    for (id, account) in [(&first.runtime, &first.account), (&runtime.id, &second)] {
        let mut input = from_m4_resource(&registry, &descriptor, id, &res, &task_spec(), "offline")?;
        assert_eq!(&input.account_id, account);
        let preview = evaluate(&registry, &input);
        assert!(preview.eligible && !preview.automatic_dispatch);
        input.account_id = if account == &second { first.account.clone() } else { second.clone() };
        assert_eq!(evaluate(&registry, &input).blockers, [BlockerReason::ResourceBindingMismatch]);
    }

    // Membership in two pools does not let a runtime borrow the other pool's capacity.
    let other = poolid("alternate");
    registry.register_pool(ResourcePoolEntity {
        id: other.clone(), provider_id: None, display_name: "alternate".into(),
    })?;
    registry.bind_account_pool(&second, &other)?;
    let mut input = from_m4_resource(&registry, &descriptor, &runtime.id, &res, &task_spec(), "offline")?;
    input.resource_pool = Some(other);
    assert_eq!(evaluate(&registry, &input).blockers, [BlockerReason::ResourceBindingMismatch]);
    let unbound = rtid("unbound");
    registry.register_runtime(RuntimeEntity {
        id: unbound.clone(), resource_pool: None, ..runtime
    })?;
    assert!(matches!(
        from_m4_resource(&registry, &descriptor, &unbound, &res, &task_spec(), "offline"),
        Err(AdapterError::IdentityMismatch(_))
    ));
    Ok(())
}

#[test]
fn targeted_foreign_pool_and_live_preview_remain_blocked() -> Result<()> {
    let (mut registry, family, _) = codex_setup();
    let foreign = register_family(
        &mut registry, "foreign", "other", "v1", "other", "other-account", "rt-other", "foreign-pool",
    );
    assert!(matches!(
        registry.bind_account_pool(&family.account, &foreign.pool),
        Err(AdapterError::IdentityMismatch(_))
    ));
    let descriptor = CapabilityDescriptor::new(family.identity.clone())
        .with(AdapterOperation::Start, allowed());
    let mut res = resource("codex", family.pool.as_str());
    res.profiles.push("engineering".into());
    let input = from_m4_resource(
        &registry, &descriptor, &family.runtime, &res, &task_spec(), "engineering",
    )?;
    assert_eq!(input.admission_state, Admission::Allowed);
    let decision = evaluate(&registry, &input);
    assert_eq!(decision.blockers, [BlockerReason::HostAdmissionDenied]);
    assert!(!decision.eligible && !decision.automatic_dispatch);
    Ok(())
}

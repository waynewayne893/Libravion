//! Explicit, validated Agent Registry.
//!
//! Every entity keeps its own identity dimension. In particular, model ids
//! never create resource pools and one provider may own several accounts and
//! runtimes. Registration is side-effect free with respect to the M4 store.

use super::contract::AdapterEvent;
use super::model::*;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Default)]
pub struct AgentRegistry {
    providers: BTreeMap<ProviderId, ProviderEntity>,
    adapters: BTreeMap<AdapterKey, AdapterEntity>,
    agents: BTreeMap<AgentId, AgentEntity>,
    accounts: BTreeMap<AccountId, AccountEntity>,
    models: BTreeMap<ModelId, ModelEntity>,
    pools: BTreeMap<PoolId, ResourcePoolEntity>,
    pool_accounts: BTreeMap<PoolId, BTreeSet<AccountId>>,
    runtimes: BTreeMap<RuntimeId, RuntimeEntity>,
    sessions: BTreeMap<SessionId, SessionEntity>,
}

impl AgentRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register_provider(&mut self, provider: ProviderEntity) -> AdapterResult<()> {
        if !valid_public_label(&provider.display_name) {
            return Err(AdapterError::Invalid("provider display name".into()));
        }
        if self.providers.contains_key(&provider.id) {
            return Err(AdapterError::Duplicate(format!("provider {}", provider.id)));
        }
        self.providers.insert(provider.id.clone(), provider);
        Ok(())
    }

    pub fn register_adapter(&mut self, adapter: AdapterEntity) -> AdapterResult<()> {
        if !valid_public_label(&adapter.display_name) {
            return Err(AdapterError::Invalid("adapter display name".into()));
        }
        if !self.providers.contains_key(&adapter.key.provider_id) {
            return Err(AdapterError::NotFound(format!(
                "provider {}",
                adapter.key.provider_id
            )));
        }
        if self.adapters.contains_key(&adapter.key) {
            return Err(AdapterError::Duplicate(format!(
                "adapter {}@{} for {}",
                adapter.key.adapter_id, adapter.key.adapter_version, adapter.key.provider_id
            )));
        }
        self.adapters.insert(adapter.key.clone(), adapter);
        Ok(())
    }

    pub fn register_agent(&mut self, agent: AgentEntity) -> AdapterResult<()> {
        if !valid_public_label(&agent.display_name) {
            return Err(AdapterError::Invalid("agent display name".into()));
        }
        if !self.providers.contains_key(&agent.provider_id) {
            return Err(AdapterError::NotFound(format!("provider {}", agent.provider_id)));
        }
        let key = AdapterKey::new(
            agent.provider_id.clone(),
            agent.adapter_id.clone(),
            agent.adapter_version.clone(),
        )?;
        if !self.adapters.contains_key(&key) {
            return Err(AdapterError::NotFound(format!(
                "adapter {}@{} for {}",
                key.adapter_id, key.adapter_version, key.provider_id
            )));
        }
        if self.agents.contains_key(&agent.id) {
            return Err(AdapterError::Duplicate(format!("agent {}", agent.id)));
        }
        self.agents.insert(agent.id.clone(), agent);
        Ok(())
    }

    pub fn register_account(&mut self, account: AccountEntity) -> AdapterResult<()> {
        if !self.providers.contains_key(&account.provider_id) {
            return Err(AdapterError::NotFound(format!(
                "provider {}",
                account.provider_id
            )));
        }
        if !valid_public_label(&account.fault_domain_group) {
            return Err(AdapterError::Invalid("fault domain group".into()));
        }
        if self.accounts.contains_key(&account.id) {
            return Err(AdapterError::Duplicate(format!("account {}", account.id)));
        }
        self.accounts.insert(account.id.clone(), account);
        Ok(())
    }

    pub fn register_model(&mut self, model: ModelEntity) -> AdapterResult<()> {
        if !valid_public_label(&model.display_name) {
            return Err(AdapterError::Invalid("model display name".into()));
        }
        let agent = self
            .agents
            .get(&model.agent_id)
            .ok_or_else(|| AdapterError::NotFound(format!("agent {}", model.agent_id)))?;
        if agent.provider_id != model.provider_id {
            return Err(AdapterError::IdentityMismatch("model provider/agent".into()));
        }
        if self.models.contains_key(&model.id) {
            return Err(AdapterError::Duplicate(format!("model {}", model.id)));
        }
        self.models.insert(model.id.clone(), model);
        Ok(())
    }

    pub fn register_pool(&mut self, pool: ResourcePoolEntity) -> AdapterResult<()> {
        if !valid_public_label(&pool.display_name) {
            return Err(AdapterError::Invalid("resource pool display name".into()));
        }
        if let Some(provider) = &pool.provider_id {
            if !self.providers.contains_key(provider) {
                return Err(AdapterError::NotFound(format!("provider {provider}")));
            }
        }
        if self.pools.contains_key(&pool.id) {
            return Err(AdapterError::Duplicate(format!("pool {}", pool.id)));
        }
        self.pools.insert(pool.id.clone(), pool);
        Ok(())
    }

    /// Membership is explicit even for provider-neutral pools. Registering
    /// a runtime never gives its account access to another pool.
    pub fn bind_account_pool(&mut self, account: &AccountId, pool: &PoolId) -> AdapterResult<()> {
        let owner = self.account(account)
            .ok_or_else(|| AdapterError::NotFound(format!("account {account}")))?;
        let entity = self.pool(pool)
            .ok_or_else(|| AdapterError::NotFound(format!("pool {pool}")))?;
        if entity.provider_id.as_ref().is_some_and(|id| id != &owner.provider_id) {
            return Err(AdapterError::IdentityMismatch("pool/account provider".into()));
        }
        self.pool_accounts.entry(pool.clone()).or_default().insert(account.clone());
        Ok(())
    }

    pub(super) fn verify_pool(
        &self,
        runtime: &RuntimeEntity,
        pool: &PoolId,
    ) -> AdapterResult<()> {
        if runtime.resource_pool.as_ref() != Some(pool)
            || !self.pool_accounts.get(pool).is_some_and(|ids| ids.contains(&runtime.account_id))
        {
            return Err(AdapterError::IdentityMismatch("runtime/account/pool binding".into()));
        }
        Ok(())
    }

    pub fn register_runtime(&mut self, runtime: RuntimeEntity) -> AdapterResult<()> {
        let agent = self
            .agents
            .get(&runtime.agent_id)
            .ok_or_else(|| AdapterError::NotFound(format!("agent {}", runtime.agent_id)))?;
        if runtime.provider_id != agent.provider_id
            || runtime.adapter_id != agent.adapter_id
            || runtime.adapter_version != agent.adapter_version
        {
            return Err(AdapterError::IdentityMismatch("runtime/agent binding".into()));
        }
        let adapter_key = AdapterKey::new(
            runtime.provider_id.clone(),
            runtime.adapter_id.clone(),
            runtime.adapter_version.clone(),
        )?;
        if !self.adapters.contains_key(&adapter_key) {
            return Err(AdapterError::NotFound("runtime adapter".into()));
        }
        let account = self
            .accounts
            .get(&runtime.account_id)
            .ok_or_else(|| AdapterError::NotFound(format!("account {}", runtime.account_id)))?;
        if account.provider_id != runtime.provider_id {
            return Err(AdapterError::IdentityMismatch("runtime/account provider".into()));
        }
        if let Some(pool) = &runtime.resource_pool {
            self.verify_pool(&runtime, pool)?;
        }
        if self.runtimes.contains_key(&runtime.id) {
            return Err(AdapterError::Duplicate(format!("runtime {}", runtime.id)));
        }
        self.runtimes.insert(runtime.id.clone(), runtime);
        Ok(())
    }

    pub fn register_session(&mut self, session: SessionEntity) -> AdapterResult<()> {
        let runtime = self
            .runtimes
            .get(&session.runtime_id)
            .ok_or_else(|| AdapterError::NotFound(format!("runtime {}", session.runtime_id)))?;
        if session.location != runtime.location {
            return Err(AdapterError::IdentityMismatch("session/runtime location".into()));
        }
        if let Some(model_id) = &session.model_id {
            let model = self
                .models
                .get(model_id)
                .ok_or_else(|| AdapterError::NotFound(format!("model {model_id}")))?;
            if model.agent_id != runtime.agent_id || model.provider_id != runtime.provider_id {
                return Err(AdapterError::IdentityMismatch("session model binding".into()));
            }
        }
        if self.sessions.contains_key(&session.id) {
            return Err(AdapterError::Duplicate(format!("session {}", session.id)));
        }
        self.sessions.insert(session.id.clone(), session);
        Ok(())
    }

    /// Validates that all four adapter identity dimensions are registered and
    /// mutually consistent.
    pub fn verify_identity(&self, identity: &AdapterIdentity) -> AdapterResult<()> {
        if !self.providers.contains_key(&identity.provider_id) {
            return Err(AdapterError::IdentityMismatch("provider not registered".into()));
        }
        if !self.adapters.contains_key(&identity.key()) {
            return Err(AdapterError::IdentityMismatch("adapter version not registered".into()));
        }
        let agent = self
            .agents
            .get(&identity.agent_id)
            .ok_or_else(|| AdapterError::IdentityMismatch("agent not registered".into()))?;
        if agent.provider_id != identity.provider_id
            || agent.adapter_id != identity.adapter_id
            || agent.adapter_version != identity.adapter_version
        {
            return Err(AdapterError::IdentityMismatch("agent/adapter/provider binding".into()));
        }
        Ok(())
    }

    /// Checks an event against the registered provider → agent → adapter →
    /// account → runtime chain before it can be linked to a Core dispatch.
    pub fn verify_event_origin(&self, event: &AdapterEvent) -> AdapterResult<&RuntimeEntity> {
        self.verify_identity(&event.identity)?;
        let runtime = self.runtimes.get(&event.runtime_id).ok_or_else(|| {
            AdapterError::IdentityMismatch("event runtime not registered".into())
        })?;
        if runtime.provider_id != event.identity.provider_id
            || runtime.agent_id != event.identity.agent_id
            || runtime.adapter_id != event.identity.adapter_id
            || runtime.adapter_version != event.identity.adapter_version
        {
            return Err(AdapterError::IdentityMismatch(
                "event runtime/adapter identity".into(),
            ));
        }
        if runtime.account_id != event.account_id {
            return Err(AdapterError::IdentityMismatch("event account/runtime".into()));
        }
        if let Some(session_id) = &event.session_id {
            let session = self.sessions.get(session_id).ok_or_else(|| {
                AdapterError::IdentityMismatch("event session not registered".into())
            })?;
            if session.runtime_id != runtime.id {
                return Err(AdapterError::IdentityMismatch("event session/runtime".into()));
            }
        }
        Ok(runtime)
    }

    pub fn provider(&self, id: &ProviderId) -> Option<&ProviderEntity> {
        self.providers.get(id)
    }

    pub fn adapter(&self, key: &AdapterKey) -> Option<&AdapterEntity> {
        self.adapters.get(key)
    }

    pub fn agent(&self, id: &AgentId) -> Option<&AgentEntity> {
        self.agents.get(id)
    }

    pub fn account(&self, id: &AccountId) -> Option<&AccountEntity> {
        self.accounts.get(id)
    }

    pub fn model(&self, id: &ModelId) -> Option<&ModelEntity> {
        self.models.get(id)
    }

    pub fn pool(&self, id: &PoolId) -> Option<&ResourcePoolEntity> {
        self.pools.get(id)
    }

    pub fn runtime(&self, id: &RuntimeId) -> Option<&RuntimeEntity> {
        self.runtimes.get(id)
    }

    pub fn session(&self, id: &SessionId) -> Option<&SessionEntity> {
        self.sessions.get(id)
    }

    pub fn providers(&self) -> impl Iterator<Item = &ProviderEntity> {
        self.providers.values()
    }

    pub fn adapters(&self) -> impl Iterator<Item = &AdapterEntity> {
        self.adapters.values()
    }

    pub fn agents(&self) -> impl Iterator<Item = &AgentEntity> {
        self.agents.values()
    }

    pub fn accounts(&self) -> impl Iterator<Item = &AccountEntity> {
        self.accounts.values()
    }

    pub fn models(&self) -> impl Iterator<Item = &ModelEntity> {
        self.models.values()
    }

    pub fn pools(&self) -> impl Iterator<Item = &ResourcePoolEntity> {
        self.pools.values()
    }

    pub fn runtimes(&self) -> impl Iterator<Item = &RuntimeEntity> {
        self.runtimes.values()
    }

    pub fn sessions(&self) -> impl Iterator<Item = &SessionEntity> {
        self.sessions.values()
    }
}


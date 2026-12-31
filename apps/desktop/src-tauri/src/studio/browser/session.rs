//! Per-panel session and page binding. Navigation, pause and Human takeover
//! rotate tokens so stale agent operations cannot continue.
use super::types::{BrowserBinding, BrowserControl};
use std::collections::HashMap;

#[derive(Debug, Clone)]
pub struct PanelSession {
    pub session_id: String,
    pub page_id: String,
    pub generation: u64,
    pub epoch: u64,
    pub control: BrowserControl,
}

#[derive(Clone, Default)]
pub struct BrowserHost {
    panels: HashMap<u32, PanelSession>,
    next_token: u64,
}

impl BrowserHost {
    fn token(&mut self, prefix: &str) -> String {
        self.next_token = self.next_token.saturating_add(1);
        format!("{prefix}-{}", self.next_token)
    }

    pub fn bind(&mut self, panel_id: u32, session_id: Option<&str>) -> BrowserBinding {
        let session = session_id
            .filter(|s| valid_id(s))
            .map(str::to_owned)
            .unwrap_or_else(|| format!("panel-{panel_id}"));
        if let Some(existing) = self.panels.get(&panel_id) {
            if existing.session_id == session {
                return existing.binding(panel_id);
            }
        }
        let page_id = self.token("page");
        let panel = PanelSession {
            session_id: session,
            page_id,
            generation: 1,
            epoch: 1,
            control: BrowserControl::Agent,
        };
        let binding = panel.binding(panel_id);
        self.panels.insert(panel_id, panel);
        binding
    }

    pub fn get(&self, panel_id: u32) -> Option<BrowserBinding> {
        self.panels.get(&panel_id).map(|p| p.binding(panel_id))
    }

    pub fn close(&mut self, panel_id: u32) {
        self.panels.remove(&panel_id);
    }

    pub fn rotate_page(&mut self, panel_id: u32) -> Option<BrowserBinding> {
        let page_id = self.token("page");
        let panel = self.panels.get_mut(&panel_id)?;
        panel.page_id = page_id;
        panel.generation = panel.generation.saturating_add(1);
        panel.epoch = panel.epoch.saturating_add(1);
        Some(panel.binding(panel_id))
    }

    pub fn pause(&mut self, panel_id: u32) -> Option<BrowserBinding> {
        let panel = self.panels.get_mut(&panel_id)?;
        panel.control = BrowserControl::Paused;
        panel.epoch = panel.epoch.saturating_add(1);
        Some(panel.binding(panel_id))
    }

    pub fn takeover(&mut self, panel_id: u32) -> Option<BrowserBinding> {
        let panel = self.panels.get_mut(&panel_id)?;
        panel.control = BrowserControl::Human;
        panel.epoch = panel.epoch.saturating_add(1);
        Some(panel.binding(panel_id))
    }

    pub fn resume(&mut self, panel_id: u32) -> Result<BrowserBinding, &'static str> {
        let panel = self.panels.get_mut(&panel_id).ok_or("page_closed")?;
        if panel.control == BrowserControl::Agent {
            return Err("not_paused");
        }
        panel.control = BrowserControl::Agent;
        panel.epoch = panel.epoch.saturating_add(1);
        Ok(panel.binding(panel_id))
    }

    pub fn accepts(&self, req: &super::types::BrowserToolRequest) -> bool {
        self.matches(req.panel_id, &req.session_id, &req.page_id, req.generation, req.epoch)
            .is_ok_and(|b| super::policy::deny_code(b.control, req.tool).is_none())
    }

    pub fn matches(
        &self,
        panel_id: u32,
        session_id: &str,
        page_id: &str,
        generation: u64,
        epoch: u64,
    ) -> Result<BrowserBinding, &'static str> {
        let panel = self.panels.get(&panel_id).ok_or("page_closed")?;
        if panel.session_id != session_id {
            return Err("stale_session");
        }
        if panel.page_id != page_id || panel.generation != generation {
            return Err("stale_page");
        }
        if panel.epoch != epoch {
            return Err("stale_operation");
        }
        Ok(panel.binding(panel_id))
    }
}

impl PanelSession {
    fn binding(&self, panel_id: u32) -> BrowserBinding {
        BrowserBinding {
            session_id: self.session_id.clone(),
            panel_id,
            page_id: self.page_id.clone(),
            generation: self.generation,
            epoch: self.epoch,
            control: self.control,
        }
    }
}

pub fn valid_id(value: &str) -> bool {
    (1..=80).contains(&value.len())
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b':' | b'.'))
}

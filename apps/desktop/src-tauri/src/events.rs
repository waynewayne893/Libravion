use serde_json::{json, Value};

/// Per-process sequence. Never forward raw frames, error payloads or account data.
#[derive(Default)]
pub struct Events {
    pub runtime: String,
    sequence: u64,
    sink: Option<Box<dyn Fn(Value) + Send>>,
    session: Option<i64>,
    request: Option<String>,
    pub thread: Option<String>,
    pub turn: Option<String>,
}

impl Events {
    pub fn new(runtime: String, sink: impl Fn(Value) + Send + 'static) -> Self {
        Self {
            runtime,
            sink: Some(Box::new(sink)),
            ..Self::default()
        }
    }
    pub fn scope(&mut self, session: i64, request: &str) {
        self.clear();
        self.session = Some(session);
        self.request = Some(request.to_owned());
    }
    pub fn clear(&mut self) {
        self.session = None;
        self.request = None;
        self.thread = None;
        self.turn = None;
    }
    pub fn binding(&self) -> Option<crate::stop::Binding> {
        Some(crate::stop::Binding {
            runtime_id: self.runtime.clone(),
            session_id: self.session?,
            request_id: self.request.clone()?,
            thread_id: self.thread.clone()?,
            turn_id: self.turn.clone()?,
        })
    }
    #[cfg(windows)]
    pub fn matches(
        &self,
        runtime: &str,
        session: i64,
        request: &str,
        thread: &str,
        turn: &str,
    ) -> bool {
        self.runtime == runtime
            && self.session == Some(session)
            && self.request.as_deref() == Some(request)
            && self.thread.as_deref() == Some(thread)
            && self.turn.as_deref() == Some(turn)
    }
    pub fn approval(&mut self, data: Value) -> u64 {
        self.data("approval.requested", data);
        self.sequence
    }
    pub fn emit(&mut self, kind: &'static str) {
        self.data(kind, Value::Null);
    }
    pub fn data(&mut self, kind: &'static str, data: Value) {
        debug_assert!(
            !matches!(
                crate::state_contract::classify_runtime_event(kind),
                crate::state_contract::RuntimeEventClass::Unknown
            ),
            "unclassified runtime event kind: {kind}"
        );
        self.sequence += 1;
        if let Some(sink) = &self.sink {
            sink(
                json!({"version":crate::state_contract::RUNTIME_EVENT_VERSION,"runtimeId":self.runtime,"seq":self.sequence,"kind":kind,
                "sessionId":self.session,"requestId":self.request,"threadId":self.thread,"turnId":self.turn,"data":data}),
            );
        }
    }
}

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
    pub fn emit(&mut self, kind: &'static str) {
        self.data(kind, Value::Null);
    }
    pub fn data(&mut self, kind: &'static str, data: Value) {
        self.sequence += 1;
        if let Some(sink) = &self.sink {
            sink(
                json!({"version":1,"runtimeId":self.runtime,"seq":self.sequence,"kind":kind,
                "sessionId":self.session,"requestId":self.request,"threadId":self.thread,"turnId":self.turn,"data":data}),
            );
        }
    }
}

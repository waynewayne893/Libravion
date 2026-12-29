use super::*;
use crate::{
    engineering::{Job, TerminalInput},
    native::darwin_pty::{AttachedPty, Key},
};
use std::fs::File;

#[derive(serde::Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Input {
    Line { text: String },
    Interrupt {},
    Key { key: Key },
    Resize { cols: u16, rows: u16 },
}

impl Input {
    pub(super) fn confirmation(&self) -> Ipc<Option<String>> {
        match self {
            Self::Line { text } => {
                policy::line(text)?;
                let line = if text.is_empty() {
                    "（空行）"
                } else {
                    text
                };
                Ok(Some(format!("将下面一行和回车发送到当前前台程序。命令可能修改文件或访问网络。请核对终端提示符与内容。\n\n{line}")))
            }
            Self::Key { key: Key::Eof } => Ok(Some(
                "发送 Ctrl+D。前台程序可能会处理待输入内容或退出。".into(),
            )),
            Self::Resize {
                cols: 40..=240,
                rows: 10..=90,
            }
            | Self::Interrupt {}
            | Self::Key { .. } => Ok(None),
            Self::Resize { .. } => Err("invalidInput".into()),
        }
    }
}

struct Port {
    pty: Option<AttachedPty>,
    display: display::History,
    next: u32,
    revision: u64,
    size: (u16, u16),
}

pub(super) struct Run {
    pub ticket: Ticket,
    pub root: Directory,
    job: Job,
    port: Mutex<Port>,
    pub input: Mutex<()>,
    pub stop: AtomicBool,
    pub finished: AtomicBool,
    pub fork_seen: AtomicBool,
    pub residual_seen: AtomicBool,
}

impl Run {
    pub fn new(ticket: Ticket, root: Directory, master: File) -> Result<Self> {
        if ticket.project != root.project || ticket.bound != root.bound || !root.valid() {
            return Err("目录已更改".into());
        }
        let mut job = Job::new(
            ticket.project,
            ticket.session,
            ticket.request.clone(),
            root.path.to_str().ok_or("无效目录")?.into(),
        );
        job.binding_revision = root.bound;
        let pty = AttachedPty::attach(master, job.clone())?;
        Ok(Self {
            ticket,
            root,
            job,
            port: Mutex::new(Port {
                pty: Some(pty),
                display: display::History::default(),
                next: 1,
                revision: 0,
                size: process::SIZE,
            }),
            input: Mutex::new(()),
            stop: AtomicBool::new(false),
            finished: AtomicBool::new(false),
            fork_seen: AtomicBool::new(false),
            residual_seen: AtomicBool::new(false),
        })
    }

    pub fn descriptor(&self) -> i32 {
        self.port
            .lock()
            .ok()
            .and_then(|p| p.pty.as_ref().map(AttachedPty::descriptor))
            .unwrap_or(-1)
    }

    pub fn read(&self) -> Result<usize> {
        let mut p = self.port.lock().map_err(|_| "终端状态未知")?;
        let result = p.pty.as_mut().ok_or("未连接")?.read_ready();
        let block = std::mem::take(self.job.lock()?.terminal.as_mut().ok_or("未连接")?);
        if !block.is_empty() {
            p.display.feed(&block);
            p.revision = p.revision.wrapping_add(1);
        }
        result
    }

    pub fn detach(&self) {
        let mut p = self.port.lock().unwrap_or_else(|err| err.into_inner());
        if p.pty.take().is_some() {
            p.display.finish_line();
            p.revision = p.revision.wrapping_add(1);
        }
    }

    pub fn cancel(&self) {
        // Serialize with the final permission check and single PTY syscall.
        let _guard = self.port.lock().unwrap_or_else(|err| err.into_inner());
        self.stop.store(true, Ordering::Release);
        let _ = self.job.stop(&self.ticket.request);
    }

    pub fn accepts(&self, serial: u32) -> bool {
        self.port.lock().is_ok_and(|p| {
            p.pty.is_some() && p.next == serial && !self.stop.load(Ordering::Acquire)
        })
    }

    pub fn send(&self, serial: u32, input: Input) -> Ipc<()> {
        if let Input::Line { text } = &input {
            policy::line(text)?;
        }
        let mut p = self.port.lock().map_err(|_| "unknown")?;
        if self.stop.load(Ordering::Acquire)
            || p.next != serial
            || p.pty.is_none()
            || !self.root.valid()
        {
            return Err("stale".into());
        }
        p.next = p.next.checked_add(1).ok_or("stale")?;
        let request = self.ticket.request.as_str();
        let pty = p.pty.as_mut().ok_or("stale")?;
        let mut size = None;
        let result = match input {
            Input::Key { key } => pty.key(request, key),
            other => {
                let event = match other {
                    Input::Line { text } => TerminalInput::Line { text },
                    Input::Interrupt {} => TerminalInput::Interrupt,
                    Input::Resize { cols, rows } => {
                        size = Some((cols, rows));
                        TerminalInput::Resize { cols, rows }
                    }
                    Input::Key { .. } => unreachable!(),
                };
                self.job
                    .input(request, event)
                    .and_then(|()| pty.deliver(request))
            }
        };
        if result.is_err() {
            // Including EAGAIN: this UI never replays an input or its tail.
            self.stop.store(true, Ordering::Release);
            let _ = self.job.stop(request);
            return Err("inputUnknown".into());
        }
        if let Some(size) = size {
            p.size = size;
        }
        Ok(())
    }

    pub fn view(&self, prior: Option<&Cursor>, observed: Observation) -> Result<Value> {
        let p = self.port.lock().map_err(|_| "终端状态未知")?;
        let finished = self.finished.load(Ordering::Acquire);
        let phase = if finished {
            "unknown"
        } else if self.stop.load(Ordering::Acquire) || p.pty.is_none() {
            "stopping"
        } else {
            "running"
        };
        let changed = !prior.is_some_and(|cursor| {
            cursor.request == self.ticket.request && cursor.revision == p.revision
        });
        let text = if changed || finished {
            Some(p.display.text())
        } else {
            None
        };
        let (revision, next, size) = (p.revision, p.next, p.size);
        drop(p);
        Ok(
            json!({"project":self.ticket.project,"phase":phase,"request":self.ticket.request,
            "revision":revision,"serial":next,"cols":size.0,"rows":size.1,
            "text":text, "observed":observed,
            "forkSeen": self.fork_seen.load(Ordering::Acquire),
            "residualSeen": self.residual_seen.load(Ordering::Acquire),
            "canRecover": false}),
        )
    }
}

//! Darwin master-side I/O for a single human terminal. The authorized process
//! owner, not this transport, must supply the descriptor and prove exit.
//! Only the Mac Human terminal owns a production master. Admission belongs
//! to that owner and never loosens the independent Agent engineering gate.
use super::terminal::Transcript;
use crate::{
    engineering::{Job, TerminalInput},
    Result,
};
use std::{
    fs::File,
    io::{self, Read, Write},
    os::fd::AsRawFd,
};

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Key {
    Eof,
    ClearLine,
    Backspace,
}

pub(crate) struct AttachedPty {
    master: File,
    job: Job,
    owner: (i64, i64, String),
    output: Transcript,
}

impl AttachedPty {
    pub(crate) fn attach(master: File, job: Job) -> Result<Self> {
        let fd = master.as_raw_fd();
        // SAFETY: the owned descriptor stays live through each getter.
        let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
        let descriptor = unsafe { libc::fcntl(fd, libc::F_GETFD) };
        if flags < 0
            || descriptor < 0
            || flags & libc::O_NONBLOCK == 0
            || descriptor & libc::FD_CLOEXEC == 0
            || unsafe { libc::isatty(fd) } != 1
        {
            return Err("终端端点不受支持".into());
        }
        let owner = {
            let mut s = job.lock()?;
            if s.project <= 0
                || s.session <= 0
                || s.request.is_empty()
                || s.phase != "preparing"
                || s.terminal.is_some()
                || s.stop.is_some()
                || s.input.is_some()
            {
                return Err("终端归属不明".into());
            }
            s.terminal = Some(String::new());
            s.phase = "running";
            (s.project, s.session, s.request.clone())
        };
        Ok(Self {
            master,
            job,
            owner,
            output: Transcript::default(),
        })
    }

    pub(crate) fn descriptor(&self) -> i32 {
        self.master.as_raw_fd()
    }

    fn owns(&self, project: i64, session: i64, request: &str) -> bool {
        (self.owner.0, self.owner.1, self.owner.2.as_str()) == (project, session, request)
    }

    // Serialize the final ownership/stop check with a single non-blocking
    // syscall. A short write is ambiguous: never replay even its tail.
    pub(crate) fn deliver(&mut self, request: &str) -> Result<()> {
        self.deliver_one(request, None)
    }

    pub(crate) fn key(&mut self, request: &str, key: Key) -> Result<()> {
        self.deliver_one(request, Some(key))
    }

    fn deliver_one(&mut self, request: &str, key: Option<Key>) -> Result<()> {
        let mut s = self.job.lock()?;
        if !self.owns(s.project, s.session, &s.request)
            || request != s.request
            || s.phase != "running"
            || s.stop.is_some()
            || s.terminal.is_none()
        {
            return Err("终端已停止或归属不符".into());
        }
        if key.is_some() && s.input.is_some() {
            return Err("已有待处理的输入".into());
        }
        let input = s.input.take();
        let mut write = |data: &[u8]| {
            self.master.write(data).and_then(|n| {
                if n == data.len() {
                    Ok(())
                } else {
                    Err(io::ErrorKind::WriteZero.into())
                }
            })
        };
        let result = match (&input, key) {
            (None, Some(Key::Eof)) => write(&[4]),
            (None, Some(Key::ClearLine)) => write(&[21]),
            (None, Some(Key::Backspace)) => write(&[127]),
            (Some(TerminalInput::Line { text }), _) => write(format!("{text}\n").as_bytes()),
            (Some(TerminalInput::Interrupt), _) => write(&[3]),
            (None, None) => return Err("没有待处理的输入".into()),
            (Some(TerminalInput::Resize { cols, rows }), _) => {
                let dims = libc::winsize {
                    ws_col: *cols,
                    ws_row: *rows,
                    ws_xpixel: 0,
                    ws_ypixel: 0,
                };
                // SAFETY: TIOCSWINSZ copies one initialized winsize.
                if unsafe { libc::ioctl(self.master.as_raw_fd(), libc::TIOCSWINSZ, &dims) } < 0 {
                    Err(io::Error::last_os_error())
                } else {
                    Ok(())
                }
            }
        };
        match result {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                s.input = input;
                Err(e.into())
            }
            Err(_) => {
                s.phase = "unknown";
                s.result = "输入结果未确认，已停止接收输入".into();
                Err("输入结果未确认".into())
            }
        }
    }

    /// Read at most one block per poll so an active peer cannot starve stop.
    /// A disconnected terminal never certifies the process or its descendants.
    pub(crate) fn read_ready(&mut self) -> Result<usize> {
        let mut s = self.job.lock()?;
        if !self.owns(s.project, s.session, &s.request) || s.phase != "running" {
            return Err("终端会话已变化".into());
        }
        let out = s.terminal.as_mut().ok_or("终端已关闭")?;
        let mut chunk = [0u8; 4096];
        match self.master.read(&mut chunk) {
            Ok(n) if n > 0 => {
                if self.output.append_local(out, &chunk[..n]).is_ok() {
                    return Ok(n);
                }
                self.output.finish(out);
                out.push_str("\n[输出已截断]");
            }
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
                ) =>
            {
                return Ok(0)
            }
            _ => self.output.finish(out),
        }
        s.input = None;
        s.phase = "unknown";
        s.result = "终端输出中断，进程退出尚未确认".into();
        Err("终端输出中断".into())
    }
}

impl Drop for AttachedPty {
    fn drop(&mut self) {
        if let Ok(mut s) = self.job.lock() {
            if self.owns(s.project, s.session, &s.request) && s.phase == "running" {
                s.input = None;
                s.phase = "unknown";
                s.result = "终端已断开，进程退出尚未确认".into();
            }
        }
    }
}

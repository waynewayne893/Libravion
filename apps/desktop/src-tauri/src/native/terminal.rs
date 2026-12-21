//! Human-only command/exec PTY. Never infer terminal input from model output.
use super::{json, Duration, Instant, Result, Server};
use crate::engineering::{Job, TerminalInput};
use base64::{engine::general_purpose::STANDARD, Engine};
use std::sync::mpsc::RecvTimeoutError;

impl Job {
    pub(crate) fn input(&self, request: &str, input: TerminalInput) -> Result<()> {
        let mut state = self.lock()?;
        if state.request != request
            || state.phase != "running"
            || state.terminal.is_none()
            || state.stop.is_some()
            || state.input.is_some()
        {
            return Err("终端未就绪或归属不符".into());
        }
        match &input {
            TerminalInput::Line { text }
                if text.len() <= 2048 && !text.chars().any(char::is_control) =>
            {
                ()
            }
            TerminalInput::Resize {
                cols: 40..=240,
                rows: 10..=90,
            }
            | TerminalInput::Interrupt => (),
            _ => return Err("无效终端输入".into()),
        }
        state.input = Some(input);
        Ok(())
    }
}

impl Server {
    pub(crate) fn terminal(&mut self, request: &str) -> Result<i64> {
        let job = self.job.clone().ok_or("禁止在对话连接打开终端")?;
        if job.lock()?.request != request {
            return Err("终端标识不符".into());
        }
        self.seq += 1;
        let exec = self.seq;
        self.write(json!({"id":exec,"method":"command/exec","params":{
            "command":[r"C:\Windows\System32\cmd.exe","/d","/q"],
            "cwd":job.cwd,"processId":request,"tty":true,"streamStdin":true,"streamStdoutStderr":true,
            "timeoutMs":300000,"outputBytesCap":65536,"size":{"rows":24,"cols":90},
            "sandboxPolicy":{"type":"readOnly","networkAccess":false}
        }}))?;
        {
            let mut s = job.lock()?;
            s.terminal = Some(String::new());
            s.phase = "running";
        }
        let mut deadline = Instant::now() + Duration::from_secs(305);
        let mut outstanding = None;
        let mut bytes = Vec::new();
        loop {
            if Instant::now() >= deadline {
                return Err("终端超时".into());
            }
            let next = {
                let mut s = job.lock()?;
                if s.stop.is_some() && !self.stop.requested {
                    self.stop.requested = true;
                    deadline = deadline.min(Instant::now() + Duration::from_secs(5));
                    Some(("terminate", json!({})))
                } else if outstanding.is_none() {
                    s.input.take().map(|input| match input {
                        TerminalInput::Line { text } => (
                            "write",
                            json!({"deltaBase64":STANDARD.encode(format!("{text}\r"))}),
                        ),
                        TerminalInput::Interrupt => ("write", json!({"deltaBase64":"Aw=="})),
                        TerminalInput::Resize { rows, cols } => {
                            ("resize", json!({"size":{"rows":rows,"cols":cols}}))
                        }
                    })
                } else {
                    None
                }
            };
            if let Some((verb, mut params)) = next {
                params["processId"] = json!(request);
                self.seq += 1;
                outstanding = Some(self.seq);
                self.write(
                    json!({"id":self.seq,"method":format!("command/exec/{verb}"),"params":params}),
                )?;
            }
            let v = match self.frames.recv_timeout(Duration::from_millis(60)) {
                Ok(v) => v?,
                Err(RecvTimeoutError::Timeout) => continue,
                Err(_) => return Err("终端连接中断".into()),
            };
            if v.get("id").is_some() {
                if v.get("method").is_some() {
                    let denial = crate::harness::reject_native(&v, &mut self.events);
                    self.write(denial)?;
                    return Err("终端不得申请额外权限".into());
                }
                if v.get("error").is_some() {
                    return Err("原生终端请求失败".into());
                }
                if v["id"] == exec {
                    let code = v["result"]["exitCode"].as_i64().ok_or("缺少退出码")?;
                    self.stop.terminated = true;
                    return Ok(code);
                }
                if v["id"].as_u64() == outstanding
                    && outstanding.is_some()
                    && v["result"] == json!({})
                {
                    outstanding = None;
                } else if !self.stop.requested {
                    return Err("终端回执不匹配".into());
                }
            } else if v["method"] == "command/exec/outputDelta" {
                let p = &v["params"];
                if p["processId"] != request
                    || !matches!(p["stream"].as_str(), Some("stdout" | "stderr"))
                {
                    continue;
                }
                let chunk = STANDARD.decode(p["deltaBase64"].as_str().ok_or("无效输出")?)?;
                if chunk.len() + bytes.len() > 131072 {
                    return Err("输出超限".into());
                }
                bytes.extend(chunk);
                let mut text: String = String::from_utf8_lossy(&bytes)
                    .chars()
                    .filter(|c| !c.is_control() || matches!(c, '\n' | '\t'))
                    .collect();
                if p["capReached"] == true {
                    text.push_str("\n[输出已截断]")
                }
                job.lock()?.terminal = Some(text);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn human_pty_uses_scoped_stream_and_exit_proof() -> Result<()> {
        let mut cmd = std::process::Command::new("node");
        cmd.args(["tests/stdio-fixture.mjs", "pty"]);
        let mut s = Server::spawn(cmd)?;
        let j = Job::new(1, 1, "req".into(), r"D:\fixture".into());
        s.job = Some(j.clone());
        s.initialize()?;
        let ui = std::thread::spawn(move || -> Result<()> {
            let until = Instant::now() + Duration::from_secs(4);
            while Instant::now() < until {
                let view = j.snapshot()?;
                match view["terminal"].as_str() {
                    Some("ready") => {
                        assert!(j.input("other", TerminalInput::Interrupt).is_err());
                        assert!(j
                            .input(
                                "req",
                                TerminalInput::Line {
                                    text: "two\nlines".into()
                                }
                            )
                            .is_err());
                        j.input(
                            "req",
                            TerminalInput::Line {
                                text: "sample".into(),
                            },
                        )?;
                        break;
                    }
                    _ => std::thread::sleep(Duration::from_millis(10)),
                }
            }
            while Instant::now() < until {
                if j.snapshot()?["terminal"] == "readyok" {
                    j.stop("req")?;
                    return Ok(());
                }
                std::thread::sleep(Duration::from_millis(10))
            }
            Err("terminal timed out".into())
        });
        assert_eq!(s.terminal("req")?, 0);
        ui.join().unwrap()?;
        assert!(s.stop.requested && s.stop.terminated);
        s.shutdown("terminal")?;
        Ok(())
    }
}

use crate::Result;
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc::{sync_channel, Receiver},
    time::{Duration, Instant},
};

pub struct Registry {
    pub codex: Option<PathBuf>,
    pub connection: Option<Server>,
}

impl Registry {
    pub fn discover() -> Self {
        // Never resolve via the project, a shell shim or an IPC-supplied command.
        let configured = std::env::var_os("LIBRAVION_CODEX_EXE").map(PathBuf::from);
        const NPM_BIN: &str = concat!(
            "node_modules/@openai/codex/node_modules/@openai/",
            "codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe"
        );
        let codex = configured
            .or_else(desktop_runtime)
            .or_else(|| {
                let dirs = std::env::var_os("PATH")?;
                std::env::split_paths(&dirs)
                    .filter(|p| p.is_absolute())
                    .map(|p| p.join(NPM_BIN))
                    .find(|p| p.is_file())
            })
            .filter(|p| {
                p.is_absolute() && p.is_file() && p.file_name().is_some_and(|s| s == "codex.exe")
            });
        Self {
            codex,
            connection: None,
        }
    }

    pub fn connect(&mut self, dir: &Path) -> Result<Vec<String>> {
        self.connection = None;
        let mut server = Server::open(self.codex.as_deref().ok_or("未找到 Codex Runtime")?, dir)?;
        server.initialize().map_err(|e| {
            let reason = e.to_string();
            if reason.contains("拒绝访问") {
                if let Some(note) = access_warning() {
                    return format!("{reason}。{note}");
                }
            }
            reason
        })?;
        let models = server.models.clone();
        self.connection = Some(server);
        Ok(models)
    }
}

pub struct Server {
    child: Child,
    input: Option<ChildStdin>,
    frames: Receiver<std::result::Result<Value, &'static str>>,
    diagnostics: Receiver<&'static str>,
    seq: u64,
    models: Vec<String>,
}

impl Drop for Server {
    fn drop(&mut self) {
        self.input.take();
        for _ in 0..20 {
            if let Ok(Some(_)) = self.child.try_wait() {
                return;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

const LIMIT: u64 = 4 * 1024 * 1024;
fn frame(reader: &mut impl BufRead) -> std::result::Result<Value, &'static str> {
    let mut buf = Vec::new();
    let n = reader
        .take(LIMIT)
        .read_until(b'\n', &mut buf)
        .map_err(|_| "读取失败")?;
    if n == 0 {
        return Err("标准输出已关闭");
    }
    if buf.last() != Some(&b'\n') {
        return Err("消息截断或超出 4 MiB");
    }
    serde_json::from_slice(&buf).map_err(|_| "收到非 JSON 消息")
}

// Classify locally. Never send raw diagnostics, account data or paths to the webview.
fn category(bytes: &[u8]) -> Option<&'static str> {
    let line = String::from_utf8_lossy(bytes).to_ascii_lowercase();
    if line.contains("sqlite state runtime") || line.contains("failed to open state db") {
        Some("状态数据库不可用")
    } else if line.contains("access is denied")
        || line.contains("os error 5)")
        || line.contains("permission denied")
    {
        Some("拒绝访问")
    } else if line.contains("unexpected argument") || line.contains("invalid value") {
        Some("参数不兼容")
    } else if line.contains("database") || line.contains("sqlite") {
        Some("存储错误")
    } else if line.contains("config") {
        Some("配置错误")
    } else if line.contains("panic") {
        Some("进程异常")
    } else {
        None
    }
}
// Check the access needed by Codex 0.177.4 without creating, reading or
// modifying the installation ID. This is the host's view, not a guarantee
// that a different executable has the same Windows permissions.
fn check_id(path: &Path) -> std::io::Result<()> {
    let metadata = match std::fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    if !metadata.is_file() {
        return Err(std::io::Error::other("not a regular file"));
    }
    let handle = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(path)?;
    handle.try_lock_shared().map_err(std::io::Error::from)
}

#[cfg(windows)]
fn process_is_low_integrity() -> Option<bool> {
    use std::ffi::c_void;

    const TOKEN_QUERY: u32 = 0x0008;
    const TOKEN_INTEGRITY_LEVEL: u32 = 25;
    const SECURITY_MANDATORY_MEDIUM_RID: u32 = 0x2000;

    #[repr(C)]
    struct SidAndAttributes {
        sid: *mut c_void,
        attributes: u32,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentProcess() -> *mut c_void;
        fn CloseHandle(handle: *mut c_void) -> i32;
    }

    #[link(name = "advapi32")]
    extern "system" {
        fn OpenProcessToken(
            process_handle: *mut c_void,
            desired_access: u32,
            token_handle: *mut *mut c_void,
        ) -> i32;
        fn GetTokenInformation(
            token_handle: *mut c_void,
            token_information_class: u32,
            token_information: *mut c_void,
            token_information_length: u32,
            return_length: *mut u32,
        ) -> i32;
        fn GetSidSubAuthorityCount(sid: *mut c_void) -> *mut u8;
        fn GetSidSubAuthority(sid: *mut c_void, sub_authority: u32) -> *mut u32;
    }

    unsafe {
        let mut token: *mut c_void = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 || token.is_null()
        {
            return None;
        }

        let mut needed: u32 = 0;
        let _ = GetTokenInformation(
            token,
            TOKEN_INTEGRITY_LEVEL,
            std::ptr::null_mut(),
            0,
            &mut needed,
        );
        if needed < std::mem::size_of::<SidAndAttributes>() as u32 {
            CloseHandle(token);
            return None;
        }

        let words = (needed as usize).div_ceil(std::mem::size_of::<usize>());
        let mut buf = vec![0usize; words];
        let ok = GetTokenInformation(
            token,
            TOKEN_INTEGRITY_LEVEL,
            buf.as_mut_ptr() as *mut c_void,
            needed,
            &mut needed,
        );
        CloseHandle(token);
        if ok == 0 {
            return None;
        }

        let label = &*(buf.as_ptr() as *const SidAndAttributes);
        if label.sid.is_null() {
            return None;
        }
        let count_ptr = GetSidSubAuthorityCount(label.sid);
        if count_ptr.is_null() || *count_ptr == 0 {
            return None;
        }
        let rid_ptr = GetSidSubAuthority(label.sid, u32::from(*count_ptr - 1));
        if rid_ptr.is_null() {
            return None;
        }
        Some(*rid_ptr < SECURITY_MANDATORY_MEDIUM_RID)
    }
}

#[cfg(not(windows))]
fn process_is_low_integrity() -> Option<bool> {
    None
}

fn format_access_warning(low_integrity: bool, probe: std::io::Result<()>) -> Option<String> {
    if low_integrity {
        return Some(
            "当前 Libravion 进程运行在 Windows 低完整性级别（通常因程序位于带低完整性标签的目录或由受限沙箱启动），子进程 Codex 将无法读写 installation_id（Windows 5）。请将 Libravion.exe 复制到正常目录（如 D:\\Libravion 下的独立空目录）后再运行，无需修改 .codex 权限。"
                .to_owned(),
        );
    }
    let error = probe.err()?;
    let reason = match error.raw_os_error() {
        Some(5) => "拒绝访问（Windows 5）".to_owned(),
        Some(n) => format!("系统错误 {n}"),
        None => "文件类型或锁状态异常".to_owned(),
    };
    Some(format!(
        "Libravion 无法以读写方式打开并共享锁定 Codex 的 installation_id，{reason}。请勿放宽 .codex 目录权限，请先核对进程启动来源或宿主安全拦截策略。未读取标识内容。"
    ))
}

pub fn access_warning() -> Option<String> {
    let low_integrity = process_is_low_integrity().unwrap_or(false);
    let home = std::env::var_os("CODEX_HOME")
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::home_dir().map(|p| p.join(".codex")))?;
    if !home.is_absolute() {
        return if low_integrity {
            format_access_warning(true, Ok(()))
        } else {
            None
        };
    }
    format_access_warning(low_integrity, check_id(&home.join("installation_id")))
}

fn desktop_runtime() -> Option<PathBuf> {
    if let Some(exe) = std::env::var_os("CODEX_APP_RUNTIME_CLI_PATH")
        .map(PathBuf::from)
        .filter(|p| {
            p.is_absolute() && p.is_file() && p.file_name().is_some_and(|s| s == "codex.exe")
        })
    {
        return Some(exe);
    }
    let root = PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("OpenAI/Codex/bin");
    if !root.is_absolute() {
        return None;
    }
    let mut choices = std::fs::read_dir(root)
        .ok()?
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .map(|e| e.path().join("codex.exe"))
        .filter(|p| p.is_file());
    let exe = choices.next()?;
    // Do not guess the active version if an update left several installations.
    choices.next().is_none().then_some(exe)
}

impl Server {
    fn open(exe: &Path, dir: &Path) -> Result<Self> {
        std::fs::create_dir_all(dir)?;
        if dir.read_dir()?.next().is_some() {
            return Err("运行目录非空，已停止连接".into());
        }
        let mut cmd = Command::new(exe);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        cmd.current_dir(dir).args(["app-server", "--stdio"]);
        for key in [
            "hooks",
            "shell_tool",
            "apps",
            "plugins",
            "computer_use",
            "image_generation",
            "browser_use",
            "view_image",
            "sleep_tool",
            "shell_snapshot",
            "multi_agent",
        ] {
            cmd.args(["--disable", key]);
        }
        for setting in [
            "notify=[]",
            "agents.enabled=false",
            "web_search=\"disabled\"",
            "mcp_servers={}",
            "project_doc_max_bytes=0",
            "model_provider=\"openai\"",
            "sandbox_mode=\"read-only\"",
            "approval_policy=\"never\"",
        ] {
            cmd.args(["-c", setting]);
        }
        for key in [
            "OPENAI_API_KEY",
            "CODEX_API_KEY",
            "OPENAI_BASE_URL",
            "CODEX_THREAD_ID",
            "CODEX_SESSION_ID",
            "CODEX_APP_TOOLS_PIPE_PATH",
            "CODEX_MCP_PARENT_PID",
            "CODEX_MCP_PARENT_BINDING",
            "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
        ] {
            cmd.env_remove(key);
        }
        Self::spawn(cmd)
    }
    fn spawn(mut cmd: Command) -> Result<Self> {
        let mut child = cmd
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        let input = child.stdin.take();
        let mut reader = BufReader::new(child.stdout.take().unwrap());
        let mut stderr = BufReader::new(child.stderr.take().unwrap());
        let (errors, diagnostics) = sync_channel(4);
        std::thread::spawn(move || {
            let mut line = vec![];
            loop {
                line.clear();
                match (&mut stderr).take(8192).read_until(b'\n', &mut line) {
                    Ok(0) | Err(_) => break,
                    _ => {
                        if let Some(reason) = category(&line) {
                            let _ = errors.try_send(reason);
                        }
                    }
                }
            }
        });
        let (tx, frames) = sync_channel(32);
        std::thread::spawn(move || loop {
            let value = frame(&mut reader);
            let stop = value.is_err();
            if tx.send(value).is_err() || stop {
                break;
            }
        });
        Ok(Self {
            diagnostics,
            child,
            input,
            frames,
            seq: 0,
            models: vec![],
        })
    }
    fn write(&mut self, value: Value) -> Result<()> {
        let pipe = self.input.as_mut().ok_or("连接已关闭")?;
        writeln!(pipe, "{value}")?;
        pipe.flush()?;
        Ok(())
    }
    fn next(&mut self, deadline: Instant) -> Result<Value> {
        let remaining = deadline
            .checked_duration_since(Instant::now())
            .ok_or("Codex 超时")?;
        let v = match self.frames.recv_timeout(remaining) {
            Ok(Ok(value)) => value,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                return Err("Codex 等待响应超时".into())
            }
            result => {
                let reason = result
                    .ok()
                    .and_then(|v| v.err())
                    .unwrap_or("读取线程已结束");
                let detail = self
                    .diagnostics
                    .recv_timeout(Duration::from_millis(120))
                    .unwrap_or("无附加诊断");
                let status = self
                    .child
                    .try_wait()?
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| "退出状态未确认".into());
                return Err(format!("Codex {reason} · {status} · {detail}").into());
            }
        };
        if v.get("id").is_some() && v.get("method").is_some() {
            self.write(json!({"id":v["id"],"error":{"code":-32601,"message":"Denied by client"}}))?;
            return Err("已拒绝 Codex 客户端请求".into());
        }
        Ok(v)
    }
    fn call(&mut self, method: &str, params: Value) -> Result<Value> {
        self.seq += 1;
        self.write(json!({"id":self.seq,"method":method,"params":params}))?;
        let deadline = Instant::now() + Duration::from_secs(35);
        loop {
            let mut v = self.next(deadline).map_err(|e| format!("{method} · {e}"))?;
            if v.get("id").is_none() {
                continue;
            }
            if v["id"] != self.seq {
                return Err("响应序号不匹配".into());
            }
            if v.get("error").is_some() || v.get("result").is_none() {
                return Err(format!(
                    "Codex 未完成 {method}，错误码 {}",
                    v["error"]["code"].as_i64().unwrap_or(-1)
                )
                .into());
            }
            return Ok(v["result"].take());
        }
    }
    fn initialize(&mut self) -> Result<()> {
        self.call("initialize",json!({"clientInfo":{"name":"libravion","title":"Libravion","version":"0.1.0"},"capabilities":{"experimentalApi":true}}))?;
        self.write(json!({"method":"initialized","params":{}}))?;
        let mut cursor = Value::Null;
        for _ in 0..16 {
            let page = self.call(
                "model/list",
                json!({"cursor":cursor,"limit":100,"includeHidden":false,"modelProvider":"openai"}),
            )?;
            for m in page["data"].as_array().ok_or("无效的模型目录")? {
                if m["hidden"] == true {
                    continue;
                }
                let name = field(m, "model")?.to_string();
                if !self.models.contains(&name) {
                    if m["isDefault"] == true {
                        self.models.insert(0, name)
                    } else {
                        self.models.push(name)
                    }
                }
            }
            cursor = page["nextCursor"].clone();
            if cursor.is_null() {
                if self.models.is_empty() {
                    return Err("没有可用模型".into());
                }
                return Ok(());
            }
        }
        Err("模型分页超限".into())
    }
    pub fn prepare(&mut self, previous: Option<&str>, model: &str) -> Result<String> {
        if !self.models.iter().any(|m| m == model) {
            return Err("请选择本次发现的模型".into());
        }
        let account = self.call("account/read", json!({"refreshToken":false}))?;
        if account["account"]["type"] != "chatgpt" {
            return Err("仅允许使用现有 ChatGPT 登录".into());
        }
        let limits = self.call("account/rateLimits/read", json!({}))?;
        if limits["ordinaryUsageAllowed"] != true {
            return Err("未确认可用订阅额度，未发送".into());
        }
        let mut args = json!({"model":model,"modelProvider":"openai","sandbox":"read-only","approvalPolicy":"never",
            "developerInstructions":"Respond only with plain text. Never use any tools, files, commands, agents or web search."});
        let method = if let Some(id) = previous {
            args["threadId"] = json!(id);
            "thread/resume"
        } else {
            args["environments"] = json!([]);
            "thread/start"
        };
        let r = self.call(method, args)?;
        let id = field(&r["thread"], "id")?;
        if previous.is_some_and(|p| p != id)
            || r["modelProvider"] != "openai"
            || r["model"] != model
            || r["approvalPolicy"] != "never"
            || r["sandbox"]["type"] != "readOnly"
            || r["sandbox"]["networkAccess"] != false
            || r["thread"]["status"]["type"] == "active"
        {
            return Err("线程、模型或隔离策略不匹配，未发送".into());
        }
        Ok(id.to_owned())
    }
    pub fn turn(
        &mut self,
        thread: &str,
        prompt: &str,
        mut emit: impl FnMut(&str),
    ) -> Result<(String, String)> {
        let r=self.call("turn/start",json!({"threadId":thread,"input":[{"type":"text","text":prompt,"text_elements":[]}],
            "environments":[],"serviceTierForTurn":"default","sandboxPolicy":{"type":"readOnly","networkAccess":false},"approvalPolicy":"never"}))?;
        let turn = field(&r["turn"], "id")?;
        let deadline = Instant::now() + Duration::from_secs(120);
        let mut reply = String::new();
        loop {
            let v = self.next(deadline)?;
            match event(&v, thread, turn)? {
                Event::Delta(s) => emit(s),
                Event::Message(s) => {
                    if !reply.is_empty() {
                        reply.push('\n')
                    }
                    reply.push_str(s)
                }
                Event::Done if !reply.trim().is_empty() => return Ok((turn.into(), reply)),
                Event::Done => return Err("未收到完整的文本消息".into()),
                Event::Skip => {}
            }
        }
    }
}

fn field<'a>(v: &'a Value, key: &str) -> Result<&'a str> {
    v[key]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Codex 响应缺少必需字段".into())
}
#[derive(Debug, PartialEq)]
enum Event<'a> {
    Delta(&'a str),
    Message(&'a str),
    Done,
    Skip,
}

fn event<'a>(v: &'a Value, thread: &str, turn: &str) -> Result<Event<'a>> {
    let p = &v["params"];
    if p["threadId"] != thread {
        return Ok(Event::Skip);
    }
    if v["method"] == "turn/completed" && p["turn"]["id"] == turn {
        if p["turn"]["status"] != "completed" {
            return Err("Codex 未成功完成本轮".into());
        }
        return Ok(Event::Done);
    }
    if p["turnId"] != turn {
        return Ok(Event::Skip);
    }
    match v["method"].as_str() {
        Some("item/agentMessage/delta") => Ok(Event::Delta(field(p, "delta")?)),
        Some("item/completed") if p["item"]["type"] == "agentMessage" => {
            Ok(Event::Message(field(&p["item"], "text")?))
        }
        Some("item/started")
            if !matches!(
                p["item"]["type"].as_str(),
                Some("userMessage" | "agentMessage" | "reasoning" | "plan")
            ) =>
        {
            Err("已停止非文本操作".into())
        }
        _ => Ok(Event::Skip),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn low_integrity_warning_guides_relocation_not_acl_edits() {
        let ok_probe = format_access_warning(true, Ok(()))
            .expect("low integrity should warn before connecting");
        assert!(ok_probe.contains("低完整性级别"));
        assert!(ok_probe.contains("无需修改 .codex 权限"));

        let os5_probe = format_access_warning(
            true,
            Err(std::io::Error::from_raw_os_error(5)),
        )
        .expect("low integrity with os error 5 should warn");
        assert!(os5_probe.contains("低完整性级别"));
        assert!(os5_probe.contains("无需修改 .codex 权限"));

        assert_eq!(format_access_warning(false, Ok(())), None);
        let medium_os5 = format_access_warning(false, Err(std::io::Error::from_raw_os_error(5)))
            .expect("medium integrity os error 5 should warn");
        assert!(medium_os5.contains("拒绝访问（Windows 5）"));
        assert!(medium_os5.contains("请勿放宽 .codex 目录权限"));
    }

    #[cfg(windows)]
    #[test]
    fn windows_integrity_probe_reads_current_token() {
        assert!(process_is_low_integrity().is_some());
    }

    #[test]
    fn id_probe_neither_creates_nor_rewrites() -> Result<()> {
        let root = std::env::temp_dir().join(format!(
            "lv-probe-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)?
                .as_nanos()
        ));
        std::fs::create_dir(&root)?;
        let path = root.join("installation_id");
        check_id(&path)?;
        assert!(!path.exists());
        assert!(check_id(&root).is_err());
        std::fs::write(&path, b"fixture")?;
        check_id(&path)?;
        let other = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&path)?;
        other.try_lock()?;
        assert!(check_id(&path).is_err());
        drop(other);
        assert_eq!(std::fs::read(&path)?, b"fixture");
        std::fs::remove_file(path)?;
        std::fs::remove_dir(root)?;
        Ok(())
    }

    #[test]
    fn classify_without_disclosing_paths() {
        assert_eq!(
            category(b"Error: permission denied (os error 5)"),
            Some("拒绝访问")
        );
        assert_eq!(
            category(b"failed to initialize SQLite state runtime under /private: os error 5)"),
            Some("状态数据库不可用")
        );
        assert_eq!(category(b"opaque data /private"), None);
    }

    #[test]
    fn scoped_events_only() -> Result<()> {
        let v = json!({"method":"item/agentMessage/delta","params":{"threadId":"a","turnId":"b","delta":"hello"}});
        assert_eq!(event(&v, "a", "b")?, Event::Delta("hello"));
        assert_eq!(event(&v, "c", "b")?, Event::Skip);
        assert_eq!(event(&v, "a", "d")?, Event::Skip);
        let v = json!({"method":"item/completed","params":{"threadId":"a","turnId":"b","item":{"type":"agentMessage","text":"hello"}}});
        assert_eq!(event(&v, "a", "b")?, Event::Message("hello"));
        let mut end = json!({"method":"turn/completed","params":{"threadId":"a","turn":{"id":"b","status":"failed"}}});
        assert!(event(&end, "a", "b").is_err());
        end["params"]["turn"]["status"] = json!("completed");
        assert_eq!(event(&end, "a", "b")?, Event::Done);
        Ok(())
    }
    #[test]
    fn broken_or_unterminated_frames_stop() {
        for s in ["{", "{}\n\nbad", "bad\n"] {
            let mut reader = s.as_bytes();
            if s.starts_with("{}") {
                assert_eq!(frame(&mut reader), Ok(json!({})))
            }
            assert!(frame(&mut reader).is_err());
        }
    }
    fn fixture(mode: &str) -> Result<Server> {
        let mut cmd = Command::new("node");
        cmd.args(["tests/stdio-fixture.mjs", mode]);
        let mut server = Server::spawn(cmd)?;
        server.initialize()?;
        Ok(server)
    }
    #[test]
    fn subprocess_pagination_and_turn() -> Result<()> {
        let mut server = fixture("allow")?;
        assert_eq!(server.models, ["a", "b"]);
        assert!(server.prepare(None, "hidden").is_err());
        let thread = server.prepare(None, "a")?;
        let mut stream = String::new();
        let (_, reply) = server.turn(&thread, "hi", |d| stream.push_str(d))?;
        assert_eq!(stream, "hel");
        assert_eq!(reply, "hello");
        assert_eq!(server.prepare(Some(&thread), "b")?, thread);
        assert!(server.prepare(Some("different"), "b").is_err());
        Ok(())
    }
    #[test]
    fn no_included_usage_no_thread() -> Result<()> {
        let mut server = fixture("deny")?;
        assert!(server.prepare(None, "a").is_err());
        assert_eq!(server.seq, 5);
        Ok(())
    }
}

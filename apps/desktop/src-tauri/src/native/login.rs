use super::*;
use url::Url;

type Outcome<T> = std::result::Result<T, &'static str>;

// Only a host-owned URL from the official stdio exchange can reach the
// system browser. Never put the URL, login ID, or vendor error on IPC.
fn browser_url(raw: &str) -> Outcome<Url> {
    let url = Url::parse(raw).map_err(|_| "invalidLoginUrl")?;
    if url.scheme() != "https"
        || !matches!(url.host_str(), Some("auth.openai.com" | "chatgpt.com"))
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || raw.len() > 16384
    {
        return Err("invalidLoginUrl");
    }
    let mut redirects = url.query_pairs().filter(|(key, _)| key == "redirect_uri");
    let (_, value) = redirects.next().ok_or("invalidLoginUrl")?;
    let callback = Url::parse(&value).map_err(|_| "invalidLoginUrl")?;
    if redirects.next().is_some()
        || callback.scheme() != "http"
        || !matches!(
            callback.host_str(),
            Some("localhost" | "127.0.0.1" | "[::1]")
        )
        || callback.port().is_none()
        || callback.path() != "/auth/callback"
        || !callback.username().is_empty()
        || callback.password().is_some()
    {
        return Err("invalidLoginUrl");
    }
    Ok(url)
}

impl Server {
    fn browser_login(
        &mut self,
        cancelled: impl Fn() -> bool,
        open: impl FnOnce(&Url) -> bool,
        deadline: Instant,
    ) -> Outcome<()> {
        if cancelled() {
            return Err("cancelled");
        }
        #[cfg(target_os = "macos")]
        let prev_h2_auth = self.chat.as_mut().map(|chat| {
            let prev = chat.h2_auth_only;
            chat.h2_auth_only = true;
            prev
        });
        let exchange = (|| -> Outcome<()> {
            let start = self
                .call("account/login/start", json!({"type":"chatgpt"}))
                .map_err(|_| "loginRpcFailed")?;
            let id = start["loginId"]
                .as_str()
                .filter(|s| !s.is_empty() && s.len() <= 256)
                .ok_or("invalidLoginResponse")?;
            let wait = (|| {
                if start["type"] != "chatgpt" {
                    return Err("invalidLoginResponse");
                }
                let url = browser_url(start["authUrl"].as_str().ok_or("invalidLoginUrl")?)?;
                if cancelled() {
                    return Err("cancelled");
                }
                if !open(&url) {
                    return Err("browserFailed");
                }
                loop {
                    if cancelled() {
                        return Err("cancelled");
                    }
                    let remaining = deadline.saturating_duration_since(Instant::now());
                    if remaining.is_zero() {
                        return Err("timeout");
                    }
                    let frame = match self
                        .frames
                        .recv_timeout(remaining.min(Duration::from_millis(100)))
                    {
                        Ok(Ok(v)) if v.get("id").is_none() => v,
                        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
                        _ => return Err("loginTransportFailed"),
                    };
                    // Login waits on the raw channel. A change can precede a
                    // rejection or cancellation and must also revoke the old
                    // session in those cases.
                    self.observe_account_signal(&frame);
                    if frame["method"] != "account/login/completed"
                        || frame["params"]["loginId"] != id
                    {
                        continue;
                    }
                    if cancelled() {
                        return Err("cancelled");
                    }
                    if frame["params"]["success"] != true {
                        return Err("loginRejected");
                    }
                    return Ok(());
                }
            })();
            if let Err(reason) = wait {
                if reason != "loginRejected" {
                    // Only report cancellation after native acknowledgement.
                    let response = self
                        .call("account/login/cancel", json!({"loginId":id}))
                        .map_err(|_| "cancelUnconfirmed")?;
                    if response["status"] != "canceled" && response["status"] != "cancelled" {
                        return Err("cancelUnconfirmed");
                    }
                }
                return Err(reason);
            }
            Ok(())
        })();
        #[cfg(target_os = "macos")]
        if let (Some(prev), Some(chat)) = (prev_h2_auth, self.chat.as_mut()) {
            chat.h2_auth_only = prev;
        }
        exchange?;
        self.check_account().map_err(|_| "accountUnconfirmed")?;
        Ok(())
    }
}

impl Registry {
    pub(crate) fn login_chatgpt(
        &mut self,
        dir: &Path,
        cancelled: impl Fn() -> bool,
        deadline: Instant,
    ) -> Outcome<Value> {
        if crate::provider_stats::no_provider_mode() || access_status().blocked {
            return Err("runtimeBlocked");
        }
        if cancelled() {
            return Err("cancelled");
        }
        if !self.active_tasks().is_empty() {
            return Err("runtimeBusy");
        }
        self.maintain(Instant::now())
            .map_err(|_| "runtimeBlocked")?;
        let temporary = self.connection.is_none();
        #[cfg(target_os = "macos")]
        if temporary {
            // Even a login-only launch must own the pinned, isolated B1 home.
            self.connect(dir, Events::default()).map_err(|_| "runtimeLaunchFailed")?;
        }
        #[cfg(not(target_os = "macos"))]
        if temporary {
            let exe = self.codex.as_deref().ok_or("cliMissing")?;
            crate::provider_stats::note_codex_start();
            let mut server = Server::open(exe, dir).map_err(|_| "runtimeLaunchFailed")?;
            if server.handshake().is_err() {
                self.connection = Some(server);
                self.close("login-handshake")
                    .map_err(|_| "exitUnconfirmed")?;
                return Err("runtimeHandshakeFailed");
            }
            self.connection = Some(server);
        }
        let server = self.connection.as_mut().ok_or("runtimeLaunchFailed")?;
        let result = server
            .browser_login(
                cancelled,
                crate::google_identity::open_codex_browser,
                deadline,
            )
            .and_then(|()| {
                let snapshot = server.read_account_at(crate::agent_account::now_secs());
                if snapshot["account"]["type"] != "chatgpt" {
                    return Err("accountUnconfirmed");
                }
                Ok(snapshot)
            });
        // A changed account invalidates every catalog selection. Require a
        // fresh connect, never continue a turn using the previous identity.
        if temporary
            || result.is_ok()
            || !matches!(result, Err("cancelled" | "loginRejected" | "timeout"))
        {
            self.close("account-change")
                .map_err(|_| "exitUnconfirmed")?;
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restrict_oauth_destination_and_callback() {
        let tail = "?redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback";
        for origin in ["https://chatgpt.com", "https://auth.openai.com"] {
            assert!(browser_url(&format!("{origin}/oauth/authorize{tail}")).is_ok());
        }
        for origin in [
            "http://chatgpt.com",
            "https://chatgpt.com.invalid",
            "https://x@chatgpt.com",
            "https://chatgpt.com:8443",
        ] {
            assert!(browser_url(&format!("{origin}/{tail}")).is_err());
        }
        assert!(browser_url(
            "https://chatgpt.com/?redirect_uri=http://other.invalid:90/auth/callback"
        )
        .is_err());
        assert!(browser_url(&format!("https://chatgpt.com/{tail}&redirect_uri=x")).is_err());
    }

    #[test]
    fn stdio_login_only_accepts_own_completion_and_supports_cancel() -> Result<()> {
        for mode in [
            "login-success",
            "login-cancel",
            "login-rejected",
            "login-wrong",
        ] {
            let mut cmd = Command::new("node");
            cmd.args(["tests/stdio-fixture.mjs", mode]);
            #[cfg(target_os = "macos")]
            std::os::unix::process::CommandExt::process_group(&mut cmd, 0);
            let mut server = Server::spawn(cmd)?;
            server.handshake()?;
            #[cfg(target_os = "macos")]
            {
                server.chat = Some(chat::Evidence::default());
            }
            let opened = std::cell::Cell::new(false);
            let outcome = server.browser_login(
                || mode == "login-cancel" && opened.get(),
                |_| {
                    opened.set(true);
                    true
                },
                Instant::now() + Duration::from_secs(if mode == "login-wrong" { 1 } else { 6 }),
            );
            assert!(opened.get());
            assert_eq!(server.account_revoked, matches!(mode, "login-success" | "login-rejected"));
            #[cfg(target_os = "macos")]
            assert!(!server.chat.as_ref().unwrap().h2_auth_only);
            assert_eq!(
                outcome,
                match mode {
                    "login-success" => Ok(()),
                    "login-cancel" => Err("cancelled"),
                    "login-rejected" => Err("loginRejected"),
                    _ => Err("timeout"),
                }
            );
        }
        Ok(())
    }
}

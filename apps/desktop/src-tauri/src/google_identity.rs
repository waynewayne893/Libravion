//! Optional Google desktop identity. Keep the entire OIDC flow inside the host.
use openidconnect::{
    core::{CoreAuthenticationFlow, CoreClient, CoreJwsSigningAlgorithm, CoreProviderMetadata},
    AuthType, AuthorizationCode, ClientId, ClientSecret, CsrfToken, HttpRequest, HttpResponse,
    IssuerUrl, Nonce, PkceCodeChallenge, RedirectUrl, Scope, SyncHttpClient, TokenResponse,
};
use serde::{Deserialize, Serialize};
use std::{
    io::{self, Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
#[cfg(target_os = "macos")]
#[path = "google_client_mac.rs"]
pub(crate) mod desktop_client;
use subtle::ConstantTimeEq;
use tauri::{State, WebviewWindow};

const ISSUER: &str = "https://accounts.google.com";
const DISCOVERY: &str = "https://accounts.google.com/.well-known/openid-configuration";
const AUTHORIZE: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN: &str = "https://oauth2.googleapis.com/token";
const JWKS: &str = "https://www.googleapis.com/oauth2/v3/certs";
const CALLBACK: &str = "/google-identity/callback";
const CLIENT_ENV: &str = "LIBRAVION_GOOGLE_CLIENT_ID";
const CLIENT_SECRET_ENV: &str = "LIBRAVION_GOOGLE_CLIENT_SECRET";
const WAIT: Duration = Duration::from_secs(180);
const HTTP_LIMIT: u64 = 64 * 1024;
const CALLBACK_LIMIT: usize = 8192;
const STORE_LIMIT: u64 = 16 * 1024;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct VerifiedIdentity {
    pub sub: String,
    pub email: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub verified_at: u64,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum View {
    NotConfigured,
    Offline,
    Ready,
    Waiting,
    SignedIn {
        email: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        name: Option<String>,
    },
    Failed { reason: Failure },
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Failure {
    Denied,
    Timeout,
    Browser,
    Network,
    TokenRejected,
    Stale,
}

#[derive(Clone)]
pub struct Host {
    blocked: bool,
    client: Option<ClientId>,
    client_secret: Option<ClientSecret>,
    store_path: Arc<Mutex<Option<PathBuf>>>,
    state: Arc<Mutex<Attempt>>,
}

struct Attempt {
    // Only the opt-in Mac UI may supply this public ID. An existing
    // deployment client always wins and cannot be changed by a renderer.
    local_client: Option<ClientId>,
    ticket: u64,
    view: View,
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn client_id(raw: &str) -> Option<ClientId> {
    let prefix = raw.trim().strip_suffix(".apps.googleusercontent.com")?;
    if prefix.is_empty()
        || prefix.len() > 160
        || !prefix
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return None;
    }
    Some(ClientId::new(raw.trim().to_owned()))
}

fn client_secret(raw: &str) -> Option<ClientSecret> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 256 || trimmed.chars().any(char::is_control) {
        return None;
    }
    Some(ClientSecret::new(trimmed.to_owned()))
}

fn configured_client() -> (Option<ClientId>, Option<ClientSecret>) {
    let id = std::env::var(CLIENT_ENV)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| option_env!("LIBRAVION_GOOGLE_CLIENT_ID").map(str::to_owned))
        .as_deref()
        .and_then(client_id);
    // Desktop OAuth is a public client with PKCE. A client secret is not a
    // public parameter and must never be compiled into the release binary.
    // A runtime environment value remains available for an explicitly
    // configured confidential client, and is absent from the executable.
    let secret = std::env::var(CLIENT_SECRET_ENV)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .as_deref()
        .and_then(client_secret);
    (id, secret)
}

#[cfg(windows)]
fn dpapi_protect(plaintext: &[u8]) -> io::Result<Vec<u8>> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };
    let mut in_blob = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(plaintext.len()).map_err(|_| io::Error::other("identity too large"))?,
        pbData: plaintext.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();
    let ok = unsafe {
        CryptProtectData(
            &mut in_blob,
            null(),
            null(),
            null_mut(),
            null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok == 0 || out_blob.pbData.is_null() {
        return Err(io::Error::last_os_error());
    }
    let slice = unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) };
    let owned = slice.to_vec();
    unsafe {
        LocalFree(out_blob.pbData.cast());
    }
    Ok(owned)
}

#[cfg(windows)]
fn dpapi_unprotect(ciphertext: &[u8]) -> io::Result<Vec<u8>> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };
    let mut in_blob = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(ciphertext.len()).map_err(|_| io::Error::other("identity too large"))?,
        pbData: ciphertext.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();
    let ok = unsafe {
        CryptUnprotectData(
            &mut in_blob,
            null_mut(),
            null(),
            null_mut(),
            null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok == 0 || out_blob.pbData.is_null() {
        return Err(io::Error::last_os_error());
    }
    let slice = unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) };
    let owned = slice.to_vec();
    unsafe {
        LocalFree(out_blob.pbData.cast());
    }
    Ok(owned)
}

#[cfg(not(any(windows, target_os = "macos")))]
fn dpapi_protect(_plaintext: &[u8]) -> io::Result<Vec<u8>> {
    Err(io::Error::other("DPAPI unavailable on non-Windows"))
}

#[cfg(not(any(windows, target_os = "macos")))]
fn dpapi_unprotect(_ciphertext: &[u8]) -> io::Result<Vec<u8>> {
    Err(io::Error::other("DPAPI unavailable on non-Windows"))
}

fn validate_identity(id: &VerifiedIdentity) -> bool {
    !id.sub.is_empty()
        && id.sub.len() <= 255
        && !id.email.is_empty()
        && id.email.len() <= 254
        && !id.email.chars().any(char::is_control)
        && id
            .name
            .as_deref()
            .is_none_or(|n| !n.is_empty() && n.chars().count() <= 120 && !n.chars().any(char::is_control))
}

#[cfg(target_os = "macos")]
#[path = "google_identity_mac.rs"]
mod mac_store;
#[cfg(target_os = "macos")]
use mac_store::{load_identity, save_identity};

#[cfg(not(target_os = "macos"))]
fn save_identity(path: &Path, identity: &VerifiedIdentity) -> io::Result<()> {
    if !validate_identity(identity) {
        return Err(io::Error::other("invalid identity"));
    }
    let plaintext = serde_json::to_vec(identity).map_err(io::Error::other)?;
    let encrypted = dpapi_protect(&plaintext)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("dpapi.tmp");
    if let Err(err) = std::fs::write(&tmp, encrypted) {
        let _ = std::fs::remove_file(&tmp);
        return Err(err);
    }
    if let Err(err) = std::fs::rename(&tmp, path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(err);
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn load_identity(path: &Path) -> Option<VerifiedIdentity> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > STORE_LIMIT {
        return None;
    }
    let ciphertext = std::fs::read(path).ok()?;
    let plaintext = dpapi_unprotect(&ciphertext).ok()?;
    let identity: VerifiedIdentity = serde_json::from_slice(&plaintext).ok()?;
    validate_identity(&identity).then_some(identity)
}

#[cfg(not(target_os = "macos"))]
fn remove_identity_file(path: &Path) {
    let _ = std::fs::remove_file(path);
}

impl Default for Host {
    fn default() -> Self {
        #[cfg(target_os = "macos")]
        let supported = crate::mac_desktop::root().is_some();
        #[cfg(not(target_os = "macos"))]
        let supported = cfg!(windows);
        let blocked = crate::provider_stats::no_provider_mode() || !supported;
        let (client, secret) = if blocked {
            (None, None)
        } else {
            configured_client()
        };
        Self::new_with_secret(blocked, client, secret)
    }
}

impl Host {
    #[cfg(test)]
    fn new(blocked: bool, client: Option<ClientId>) -> Self {
        Self::new_with_secret(blocked, client, None)
    }

    fn new_with_secret(
        blocked: bool,
        client: Option<ClientId>,
        client_secret: Option<ClientSecret>,
    ) -> Self {
        let view = if blocked {
            View::Offline
        } else if client.is_some() {
            View::Ready
        } else {
            View::NotConfigured
        };
        Self {
            blocked,
            client,
            client_secret,
            store_path: Arc::new(Mutex::new(None)),
            state: Arc::new(Mutex::new(Attempt { ticket: 0, local_client: None, view })),
        }
    }

    /// Attaches the platform-protected local profile store for Libravion's primary
    /// Google identity (strictly isolated from Agent credentials). Loads a
    /// previously verified identity if present and valid; otherwise stays Ready
    /// or NotConfigured without failing startup.
    pub fn attach_store(&self, path: PathBuf) {
        if let Ok(mut slot) = self.store_path.lock() {
            *slot = Some(path.clone());
        }
        if self.blocked || crate::provider_stats::no_provider_mode() {
            return;
        }
        #[cfg(target_os = "macos")]
        if self.client.is_none() && !self.state.lock().is_ok_and(|s| s.local_client.is_some()) {
            return;
        }
        if let Some(identity) = load_identity(&path) {
            if let Ok(mut s) = self.state.lock() {
                if !matches!(s.view, View::Waiting) {
                    s.view = View::SignedIn {
                        email: identity.email,
                        name: identity.name,
                    };
                }
            }
        }
    }

    pub(crate) fn login_in_progress(&self) -> bool {
        self.state.lock().map_or(true, |state| matches!(&state.view, View::Waiting))
    }

    fn view(&self) -> Result<View, &'static str> {
        self.state
            .lock()
            .map(|s| s.view.clone())
            .map_err(|_| "账号状态暂不可用")
    }

    fn begin(&self) -> Result<(u64, ClientId, Option<ClientSecret>), &'static str> {
        // Fail closed before making a client, listener, browser, or network request.
        if self.blocked || crate::provider_stats::no_provider_mode() {
            return Err("离线模式已禁止 Google 登录");
        }
        let mut s = self.state.lock().map_err(|_| "账号状态暂不可用")?;
        let (client, secret) = match self.client.as_ref() {
            Some(client) => (client.clone(), self.client_secret.clone()),
            None => (s.local_client.clone().ok_or("尚未配置 Google 登录")?, None),
        };
        if !matches!(s.view, View::Ready | View::Failed { .. }) {
            return Err("已有登录正在进行或已登录");
        }
        s.ticket = s.ticket.checked_add(1).ok_or("请重启后重试")?;
        s.view = View::Waiting;
        Ok((s.ticket, client, secret))
    }

    fn active(&self, ticket: u64) -> bool {
        !self.blocked
            && !crate::provider_stats::no_provider_mode()
            && self
                .state
                .lock()
                .is_ok_and(|s| s.ticket == ticket && s.view == View::Waiting)
    }

    fn complete(&self, ticket: u64, outcome: Result<VerifiedIdentity, Failure>) {
        let to_persist = {
            let Ok(mut s) = self.state.lock() else {
                return;
            };
            if self.blocked
                || crate::provider_stats::no_provider_mode()
                || s.ticket != ticket
                || s.view != View::Waiting
            {
                return;
            }
            match outcome {
                Ok(identity) => {
                    s.view = View::SignedIn {
                        email: identity.email.clone(),
                        name: identity.name.clone(),
                    };
                    Some(identity)
                }
                Err(reason) => {
                    s.view = View::Failed { reason };
                    None
                }
            }
        };
        if let Some(identity) = to_persist {
            if let Ok(slot) = self.store_path.lock() {
                if let Some(path) = slot.as_ref() {
                    // A sign-out that won the race must not be undone by a late callback.
                    let Ok(state) = self.state.lock() else { return };
                    if state.ticket != ticket || !matches!(state.view, View::SignedIn { .. }) {
                        return;
                    }
                    let _ = save_identity(path, &identity);
                }
            }
        }
    }

    fn clear(&self) -> Result<View, &'static str> {
        // Use the same slot -> state order as a late successful callback.
        // A failed OS deletion must leave a visible, retryable signed-in state.
        let slot = self.store_path.lock().map_err(|_| "账号存储暂不可用")?;
        let mut s = self.state.lock().map_err(|_| "账号状态暂不可用")?;
        if self.blocked || crate::provider_stats::no_provider_mode() {
            return Ok(View::Offline);
        }
        if matches!(s.view, View::SignedIn { .. }) {
            if let Some(path) = slot.as_ref() {
                #[cfg(target_os = "macos")]
                mac_store::clear_profile(path)?;
                #[cfg(not(target_os = "macos"))]
                remove_identity_file(path);
            }
        }
        s.view = if self.client.is_some() || s.local_client.is_some() {
            View::Ready
        } else {
            View::NotConfigured
        };
        Ok(s.view.clone())
    }

    /// Cancels an active in-flight sign-in attempt on window close without
    /// erasing an already-verified, DPAPI-persisted Libravion primary account.
    fn cancel_waiting_on_close(&self) {
        if let Ok(mut s) = self.state.lock() {
            if matches!(s.view, View::Waiting) {
                s.view = if self.blocked || crate::provider_stats::no_provider_mode() {
                    View::Offline
                } else if self.client.is_some() || s.local_client.is_some() {
                    View::Ready
                } else {
                    View::NotConfigured
                };
            }
        }
    }

    fn open_if_current(&self, ticket: u64, url: &openidconnect::url::Url) -> Result<(), Failure> {
        let s = self.state.lock().map_err(|_| Failure::Stale)?;
        if self.blocked
            || crate::provider_stats::no_provider_mode()
            || s.ticket != ticket
            || s.view != View::Waiting
        {
            return Err(Failure::Stale);
        }
        open_default_browser(url)
    }
}

#[tauri::command]
pub fn google_identity_status(window: WebviewWindow, host: State<'_, Host>) -> crate::Ipc<View> {
    crate::only_main_window(&window)?;
    host.view().map_err(str::to_owned)
}

#[tauri::command]
pub fn google_identity_start(window: WebviewWindow, host: State<'_, Host>, core: State<'_, crate::Core>) -> crate::Ipc<View> {
    crate::only_main_window(&window)?;
    let _guard = core.updates.begin_agent_operation()?;
    let (ticket, client, secret) = host.begin().map_err(str::to_owned)?;
    let host = host.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let result = run(&host, ticket, client, secret);
        host.complete(ticket, result);
    });
    Ok(View::Waiting)
}

#[tauri::command]
pub fn google_identity_clear(window: WebviewWindow, host: State<'_, Host>) -> crate::Ipc<View> {
    crate::only_main_window(&window)?;
    host.clear().map_err(str::to_owned)
}

pub fn clear_on_close(window: &impl tauri::Manager<tauri::Wry>) {
    if let Some(host) = window.try_state::<Host>() {
        host.cancel_waiting_on_close();
    }
}

fn run(
    host: &Host,
    ticket: u64,
    client_id: ClientId,
    client_secret: Option<ClientSecret>,
) -> Result<VerifiedIdentity, Failure> {
    if !host.active(ticket) {
        return Err(Failure::Stale);
    }
    let https = reqwest::blocking::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|_| Failure::Network)?;
    let transport = |request: HttpRequest| {
        if !host.active(ticket) {
            return Err(io::Error::other("stale attempt"));
        }
        google_https(&https, request)
    };
    let provider = discover(&transport)?;
    if !host.active(ticket) {
        return Err(Failure::Stale);
    }
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|_| Failure::Browser)?;
    listener
        .set_nonblocking(true)
        .map_err(|_| Failure::Browser)?;
    let port = listener.local_addr().map_err(|_| Failure::Browser)?.port();
    let redirect = RedirectUrl::new(format!("http://127.0.0.1:{port}{CALLBACK}"))
        .map_err(|_| Failure::Browser)?;
    authorize_and_finish(provider, client_id, client_secret, redirect, &transport, |url, state| {
        host.open_if_current(ticket, url)?;
        wait_for_code(listener, port, state, || host.active(ticket))
    })
}

fn discover<C: SyncHttpClient>(http: &C) -> Result<CoreProviderMetadata, Failure> {
    let issuer = IssuerUrl::new(ISSUER.to_owned()).map_err(|_| Failure::Network)?;
    let provider = CoreProviderMetadata::discover(&issuer, http).map_err(|_| Failure::Network)?;
    if provider.authorization_endpoint().as_str() != AUTHORIZE
        || provider
            .token_endpoint()
            .is_none_or(|url| url.as_str() != TOKEN)
        || provider.jwks_uri().as_str() != JWKS
    {
        return Err(Failure::Network);
    }
    Ok(provider)
}

fn authorize_and_finish<C: SyncHttpClient>(
    provider: CoreProviderMetadata,
    client_id: ClientId,
    client_secret: Option<ClientSecret>,
    redirect: RedirectUrl,
    http: &C,
    get_code: impl FnOnce(&openidconnect::url::Url, &CsrfToken) -> Result<AuthorizationCode, Failure>,
) -> Result<VerifiedIdentity, Failure> {
    let client = CoreClient::from_provider_metadata(provider, client_id, client_secret)
        .set_auth_type(AuthType::RequestBody)
        .set_redirect_uri(redirect);
    let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
    let (url, state, nonce) = client
        .authorize_url(
            CoreAuthenticationFlow::AuthorizationCode,
            CsrfToken::new_random,
            Nonce::new_random,
        )
        .add_scope(Scope::new("email".to_owned()))
        .add_scope(Scope::new("profile".to_owned()))
        .add_extra_param("access_type", "online")
        .set_pkce_challenge(challenge)
        .url();
    let code = get_code(&url, &state)?;
    let token = client
        .exchange_code(code)
        .map_err(|_| Failure::Network)?
        .set_pkce_verifier(verifier)
        .request(http)
        .map_err(|_| Failure::TokenRejected)?;
    // The library verifies signature, issuer, audience, expiry and this attempt's nonce.
    let verifier = client
        .id_token_verifier()
        .set_allowed_algs([CoreJwsSigningAlgorithm::RsaSsaPkcs1V15Sha256]);
    let id_token = token.id_token().ok_or(Failure::TokenRejected)?;
    let claims = id_token
        .claims(&verifier, &nonce)
        .map_err(|_| Failure::TokenRejected)?;
    let email = claims
        .email()
        .map(|v| v.as_str())
        .filter(|v| {
            claims.email_verified() == Some(true)
                && !v.is_empty()
                && v.len() <= 254
                && !v.chars().any(char::is_control)
        })
        .ok_or(Failure::TokenRejected)?;
    let name = claims
        .name()
        .and_then(|localized| localized.get(None))
        .map(|n| n.as_str().trim())
        .filter(|n| !n.is_empty() && n.chars().count() <= 120 && !n.chars().any(char::is_control))
        .map(str::to_owned);
    // No access, refresh, or ID token ever crosses the Tauri IPC or persists.
    // Only the verified primary account summary is returned and DPAPI-protected.
    Ok(VerifiedIdentity {
        sub: claims.subject().as_str().to_owned(),
        email: email.to_owned(),
        name,
        verified_at: now_secs(),
    })
}

fn google_http_target(request: &HttpRequest) -> bool {
    use openidconnect::http::Method;
    let uri = request.uri().to_string();
    match *request.method() {
        Method::GET => matches!(uri.as_str(), DISCOVERY | JWKS),
        Method::POST => uri == TOKEN,
        _ => false,
    }
}

fn google_https(
    client: &reqwest::blocking::Client,
    request: HttpRequest,
) -> io::Result<HttpResponse> {
    if !google_http_target(&request) {
        return Err(io::Error::other("unexpected endpoint"));
    }
    let (parts, body) = request.into_parts();
    let response = client
        .request(parts.method, parts.uri.to_string())
        .headers(parts.headers)
        .body(body)
        .send()
        .map_err(|_| io::Error::other("Google transport failed"))?;
    let mut out = openidconnect::http::Response::builder().status(response.status());
    *out.headers_mut()
        .ok_or_else(|| io::Error::other("HTTP metadata"))? = response.headers().clone();
    let mut body = Vec::new();
    response
        .take(HTTP_LIMIT + 1)
        .read_to_end(&mut body)
        .map_err(|_| io::Error::other("Google response unavailable"))?;
    if body.len() as u64 > HTTP_LIMIT {
        return Err(io::Error::other("Google response too large"));
    }
    out.body(body)
        .map_err(|_| io::Error::other("invalid HTTP response"))
}

// The browser URL contains only public OAuth request parameters, never a token or verifier.
#[cfg(windows)]
fn open_default_browser(url: &openidconnect::url::Url) -> Result<(), Failure> {
    use windows::{
        core::{w, PCWSTR},
        Win32::UI::Shell::ShellExecuteW,
    };
    let wide: Vec<u16> = url.as_str().encode_utf16().chain(Some(0)).collect();
    let result = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            PCWSTR(wide.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL,
        )
    };
    if result.0 as isize > 32 {
        Ok(())
    } else {
        Err(Failure::Browser)
    }
}

#[cfg(target_os = "macos")]
fn open_default_browser(url: &openidconnect::url::Url) -> Result<(), Failure> {
    if crate::provider_stats::no_provider_mode() || url.fragment().is_some()
        || url.as_str().split_once('?').map(|v| v.0) != Some(AUTHORIZE) {
        return Err(Failure::Browser);
    }
    launch_authorization(url.as_str()).then_some(()).ok_or(Failure::Browser)
}

#[cfg(not(any(windows, target_os = "macos")))]
fn open_default_browser(_: &openidconnect::url::Url) -> Result<(), Failure> {
    Err(Failure::Browser)
}

#[cfg(target_os = "macos")]
fn launch_authorization(url: &str) -> bool {
    use std::process::{Command, Stdio};
    Command::new("/usr/bin/open")
        .args(["--", url])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| status.success())
}

pub(crate) fn open_codex_browser(url: &url::Url) -> bool {
    // Only native::login passes a validated official OAuth URL here.
    #[cfg(target_os = "macos")]
    {
        !crate::provider_stats::no_provider_mode() && launch_authorization(url.as_str())
    }
    #[cfg(not(target_os = "macos"))]
    open_default_browser(url).is_ok()
}

enum CallbackResult {
    Ignore,
    Denied,
    Code(AuthorizationCode),
}

fn parse_callback(bytes: &[u8], expected_host: &str, state: &CsrfToken) -> CallbackResult {
    let mut headers = [httparse::EMPTY_HEADER; 24];
    let mut req = httparse::Request::new(&mut headers);
    if !matches!(req.parse(bytes), Ok(httparse::Status::Complete(n)) if n == bytes.len())
        || req.method != Some("GET")
        || req.version != Some(1)
    {
        return CallbackResult::Ignore;
    }
    let mut hosts = req
        .headers
        .iter()
        .filter(|h| h.name.eq_ignore_ascii_case("host"));
    if hosts
        .next()
        .is_none_or(|h| h.value != expected_host.as_bytes())
        || hosts.next().is_some()
    {
        return CallbackResult::Ignore;
    }
    let Some(path) = req.path else {
        return CallbackResult::Ignore;
    };
    let Some(query) = path
        .strip_prefix(CALLBACK)
        .and_then(|s| s.strip_prefix('?'))
    else {
        return CallbackResult::Ignore;
    };
    let mut returned_state = None;
    let mut code = None;
    let mut error = None;
    for (name, value) in openidconnect::url::form_urlencoded::parse(query.as_bytes()) {
        let field = match name.as_ref() {
            "state" => &mut returned_state,
            "code" => &mut code,
            "error" => &mut error,
            _ => continue,
        };
        if field.replace(value).is_some() {
            return CallbackResult::Ignore;
        }
    }
    if returned_state.is_none_or(|s| !bool::from(s.as_bytes().ct_eq(state.secret().as_bytes()))) {
        return CallbackResult::Ignore;
    }
    match (code, error) {
        (Some(code), None)
            if !code.is_empty()
                && code.len() <= 2048
                && code.bytes().all(|b| b.is_ascii_graphic()) =>
        {
            CallbackResult::Code(AuthorizationCode::new(code.into_owned()))
        }
        (None, Some(error)) if !error.is_empty() => CallbackResult::Denied,
        _ => CallbackResult::Ignore,
    }
}

fn read_callback(stream: &mut TcpStream, bound: Instant) -> io::Result<Vec<u8>> {
    let mut buf = Vec::new();
    let mut piece = [0u8; 1024];
    while buf.len() < CALLBACK_LIMIT {
        let remaining = bound.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            break;
        }
        stream.set_read_timeout(Some(remaining))?;
        let n = stream.read(&mut piece)?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&piece[..n]);
        if buf.ends_with(b"\r\n\r\n") && buf.len() <= CALLBACK_LIMIT {
            return Ok(buf);
        }
    }
    Err(io::Error::other("invalid callback"))
}

fn wait_for_code(
    listener: TcpListener,
    port: u16,
    state: &CsrfToken,
    active: impl Fn() -> bool,
) -> Result<AuthorizationCode, Failure> {
    let until = Instant::now() + WAIT;
    let expected_host = format!("127.0.0.1:{port}");
    while Instant::now() < until {
        if !active() {
            return Err(Failure::Stale);
        }
        match listener.accept() {
            Ok((mut stream, peer)) if peer.ip().is_loopback() => {
                let result = read_callback(
                    &mut stream,
                    until.min(Instant::now() + Duration::from_secs(2)),
                )
                .ok()
                .map(|b| parse_callback(&b, &expected_host, state))
                .unwrap_or(CallbackResult::Ignore);
                if !active() {
                    return Err(Failure::Stale);
                }
                let (status, body) = match result {
                    CallbackResult::Code(_) => ("200 OK", "Response received. Return to Libravion to see the verified sign-in status."),
                    CallbackResult::Denied => ("200 OK", "Sign-in was not granted. Return to Libravion."),
                    CallbackResult::Ignore => ("400 Bad Request", "This is not the active Libravion sign-in callback."),
                };
                let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
                let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len());
                match result {
                    CallbackResult::Code(code) => return Ok(code),
                    CallbackResult::Denied => return Err(Failure::Denied),
                    CallbackResult::Ignore => {}
                }
            }
            Ok(_) => {}
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(80))
            }
            Err(_) => return Err(Failure::Browser),
        }
    }
    Err(Failure::Timeout)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{Duration as TimeDelta, Utc};
    use openidconnect::{
        core::{CoreIdToken, CoreIdTokenClaims, CoreJsonWebKeySet, CoreRsaPrivateSigningKey},
        Audience, EmptyAdditionalClaims, EndUserEmail, JsonWebKeyId, PrivateSigningKey,
        StandardClaims, SubjectIdentifier,
    };
    use rsa::{pkcs1::EncodeRsaPrivateKey, pkcs8::LineEnding};
    use std::{cell::RefCell, collections::HashMap, sync::OnceLock};
    const DEMO_CLIENT: &str = "mock-client.apps.googleusercontent.com";
    const DEMO_ADDRESS: &str = "grade@example.invalid";

    fn req(query: &str, host: &str) -> Vec<u8> {
        format!("GET {CALLBACK}?{query} HTTP/1.1\r\nHost: {host}\r\n\r\n").into_bytes()
    }

    #[test]
    fn oauth_callback_checks_exact_host_path_state_and_rejects_duplicate_fields() {
        let host = "127.0.0.1:43217";
        let state = CsrfToken::new("fresh-state".to_owned());
        let parse = |q| parse_callback(&req(q, host), host, &state);
        assert!(matches!(
            parse("state=fresh-state&code=synthetic-code"),
            CallbackResult::Code(_)
        ));
        assert!(matches!(
            parse("state=fresh-state&error=access_denied"),
            CallbackResult::Denied
        ));
        for query in [
            "state=stale-state&code=synthetic",
            "code=synthetic",
            "state=fresh-state&state=fresh-state&code=z",
            "state=fresh-state&code=x&code=y",
            "state=fresh-state&code=x&error=access_denied",
            "state=old&error=access_denied",
            "state=fresh-state&code=",
        ] {
            assert!(matches!(parse(query), CallbackResult::Ignore));
        }
        assert!(matches!(
            parse_callback(
                &req("state=fresh-state&code=z", "localhost:43217"),
                host,
                &state
            ),
            CallbackResult::Ignore
        ));
        assert!(matches!(
            parse_callback(
                b"GET /wrong?state=fresh-state&code=z HTTP/1.1\r\nHost: 127.0.0.1:43217\r\n\r\n",
                host,
                &state
            ),
            CallbackResult::Ignore
        ));
    }

    #[test]
    fn offline_and_unconfigured_cannot_reserve_a_login() {
        assert!(Host::new(true, client_id(DEMO_CLIENT)).begin().is_err());
        assert!(Host::new(false, None).begin().is_err());
        assert!(client_id("https://accounts.google.com").is_none());
        assert!(client_id("not@a-client.apps.googleusercontent.com").is_none());
    }

    #[test]
    fn one_attempt_at_a_time_and_cleared_or_replayed_results_cannot_sign_in() {
        let host = Host::new(false, client_id(DEMO_CLIENT));
        let (first, _, _) = host.begin().unwrap();
        let second_caller = host.clone();
        assert!(thread::spawn(move || second_caller.begin().is_err())
            .join()
            .unwrap());
        assert!(host.clear().is_ok_and(|v| v == View::Ready));
        let (second, _, _) = host.begin().unwrap();
        assert_ne!(first, second);
        host.complete(
            first,
            Ok(VerifiedIdentity {
                sub: "stale-sub".to_owned(),
                email: "stale@example.invalid".to_owned(),
                name: None,
                verified_at: now_secs(),
            }),
        );
        assert!(host.view().is_ok_and(|v| v == View::Waiting));
        host.complete(second, Err(Failure::Denied));
        host.complete(
            second,
            Ok(VerifiedIdentity {
                sub: "replay-sub".to_owned(),
                email: "replayed@example.invalid".to_owned(),
                name: None,
                verified_at: now_secs(),
            }),
        );
        assert!(host.view().is_ok_and(|v| v
            == View::Failed {
                reason: Failure::Denied
            }));
        let (third, _, _) = host.begin().unwrap();
        host.complete(
            third,
            Ok(VerifiedIdentity {
                sub: "demo-sub".to_owned(),
                email: DEMO_ADDRESS.to_owned(),
                name: Some("Demo User".to_owned()),
                verified_at: now_secs(),
            }),
        );
        let json = serde_json::to_value(host.view().unwrap()).unwrap();
        assert_eq!(
            json,
            serde_json::json!({"status":"signed_in","email":DEMO_ADDRESS,"name":"Demo User"})
        );
        assert!(host.clear().is_ok_and(|v| v == View::Ready));
    }

    fn key() -> CoreRsaPrivateSigningKey {
        static SYNTHETIC_PEM: OnceLock<String> = OnceLock::new();
        let pem = SYNTHETIC_PEM.get_or_init(|| {
            rsa::RsaPrivateKey::new(&mut rand::rngs::OsRng, 2048)
                .unwrap()
                .to_pkcs1_pem(LineEnding::LF)
                .unwrap()
                .to_string()
        });
        CoreRsaPrivateSigningKey::from_pem(pem, Some(JsonWebKeyId::new("fixture".to_owned())))
            .unwrap()
    }

    fn json_response(body: serde_json::Value) -> Result<HttpResponse, io::Error> {
        openidconnect::http::Response::builder()
            .status(200)
            .header("content-type", "application/json")
            .body(body.to_string().into_bytes())
            .map_err(io::Error::other)
    }

    fn mock_exchange(which: &str) -> Result<VerifiedIdentity, Failure> {
        mock_exchange_with_secret(which, None)
    }

    fn mock_exchange_with_secret(
        which: &str,
        secret: Option<&str>,
    ) -> Result<VerifiedIdentity, Failure> {
        let captured_nonce = RefCell::new(None::<String>);
        let signing = key();
        let http = |request: HttpRequest| {
            assert!(google_http_target(&request));
            match request.uri().to_string().as_str() {
                DISCOVERY => json_response(serde_json::json!({
                    "issuer": ISSUER, "authorization_endpoint": AUTHORIZE,
                    "token_endpoint": TOKEN, "jwks_uri": JWKS,
                    "response_types_supported": ["code"], "subject_types_supported": ["public"],
                    "id_token_signing_alg_values_supported": ["RS256"]
                })),
                JWKS => json_response(
                    serde_json::to_value(CoreJsonWebKeySet::new(vec![
                        signing.as_verification_key()
                    ]))
                    .unwrap(),
                ),
                TOKEN => {
                    assert_ne!(which, "denied", "denial must not exchange a token");
                    let fields: HashMap<_, _> =
                        openidconnect::url::form_urlencoded::parse(request.body()).collect();
                    assert_eq!(
                        fields.get("grant_type").map(|v| v.as_ref()),
                        Some("authorization_code")
                    );
                    assert_eq!(
                        fields.get("client_id").map(|v| v.as_ref()),
                        Some(DEMO_CLIENT)
                    );
                    assert_eq!(fields.get("code").map(|v| v.as_ref()), Some("fixture-code"));
                    assert!(fields.get("code_verifier").is_some_and(|v| v.len() >= 43));
                    assert_eq!(
                        fields.get("redirect_uri").map(|v| v.as_ref()),
                        Some("http://127.0.0.1:43217/google-identity/callback")
                    );
                    assert_eq!(
                        fields.get("client_secret").map(|v| v.as_ref()),
                        secret
                    );
                    assert!(!fields.contains_key("refresh_token"));
                    let actual_nonce = captured_nonce.borrow().clone().unwrap();
                    let nonce = if which == "wrong_nonce" {
                        "stale-nonce".to_owned()
                    } else {
                        actual_nonce
                    };
                    let aud = if which == "wrong_audience" {
                        "other-client.apps.googleusercontent.com"
                    } else {
                        DEMO_CLIENT
                    };
                    let issuer = if which == "wrong_issuer" {
                        "https://issuer.example.invalid"
                    } else {
                        ISSUER
                    };
                    let expired = if which == "expired" { -60 } else { 240 };
                    let claims = CoreIdTokenClaims::new(
                        IssuerUrl::new(issuer.to_owned()).unwrap(),
                        vec![Audience::new(aud.to_owned())],
                        Utc::now() + TimeDelta::seconds(expired),
                        Utc::now() - TimeDelta::seconds(90),
                        StandardClaims::new(SubjectIdentifier::new("fixture-subject".to_owned()))
                            .set_email(Some(EndUserEmail::new(DEMO_ADDRESS.to_owned())))
                            .set_email_verified(Some(which != "unverified_email"))
                            .set_name(if which == "with_name" {
                                let mut name = openidconnect::LocalizedClaim::new();
                                name.insert(None, openidconnect::EndUserName::new("Fixture User".to_owned()));
                                Some(name)
                            } else {
                                None
                            }),
                        EmptyAdditionalClaims {},
                    )
                    .set_nonce(Some(Nonce::new(nonce)));
                    let jwt = CoreIdToken::new(
                        claims,
                        &signing,
                        CoreJwsSigningAlgorithm::RsaSsaPkcs1V15Sha256,
                        None,
                        None,
                    )
                    .unwrap();
                    let encoded = if which == "bad_token" {
                        "not-a-token".to_owned()
                    } else {
                        jwt.to_string()
                    };
                    json_response(serde_json::json!({
                        "access_token": "synthetic-access", "token_type": "Bearer", "id_token": encoded
                    }))
                }
                _ => unreachable!(),
            }
        };
        let provider = discover(&http).unwrap();
        authorize_and_finish(
            provider,
            ClientId::new(DEMO_CLIENT.to_owned()),
            secret.map(|s| ClientSecret::new(s.to_owned())),
            RedirectUrl::new("http://127.0.0.1:43217/google-identity/callback".to_owned()).unwrap(),
            &http,
            |url, state| {
                assert_eq!(url.domain(), Some("accounts.google.com"));
                let qs: HashMap<_, _> = url.query_pairs().collect();
                assert_eq!(qs.get("scope").map(|s| s.as_ref()), Some("openid email profile"));
                assert_eq!(qs.get("response_type").map(|s| s.as_ref()), Some("code"));
                assert_eq!(qs.get("access_type").map(|s| s.as_ref()), Some("online"));
                assert_eq!(
                    qs.get("code_challenge_method").map(|s| s.as_ref()),
                    Some("S256")
                );
                assert_eq!(
                    qs.get("state").map(|s| s.as_ref()),
                    Some(state.secret().as_str())
                );
                assert!(qs.get("code_challenge").is_some_and(|s| s.len() >= 43));
                assert!(!qs.contains_key("code_verifier") && !qs.contains_key("client_secret"));
                captured_nonce.replace(qs.get("nonce").map(|s| s.to_string()));
                if which == "denied" {
                    Err(Failure::Denied)
                } else {
                    Ok(AuthorizationCode::new("fixture-code".to_owned()))
                }
            },
        )
    }

    #[test]
    fn google_documented_string_email_boolean_is_parsed_strictly() {
        let read = |value: serde_json::Value| {
            serde_json::from_value::<CoreIdTokenClaims>(serde_json::json!({
                "iss": ISSUER,
                "aud": [DEMO_CLIENT],
                "sub": "fixture-subject",
                "exp": 1_999_999_999_u64,
                "iat": 1_999_999_799_u64,
                "email": DEMO_ADDRESS,
                "email_verified": value
            }))
            .map(|claims| claims.email_verified())
        };
        assert_eq!(read(serde_json::json!("true")).unwrap(), Some(true));
        assert_eq!(read(serde_json::json!("false")).unwrap(), Some(false));
        assert_eq!(read(serde_json::json!(true)).unwrap(), Some(true));
        assert!(read(serde_json::json!("yes")).is_err());
    }

    #[test]
    fn synthetic_google_exchange_verifies_identity_and_rejects_invalid_results() {
        let valid = mock_exchange("valid").unwrap();
        assert_eq!(valid.email, DEMO_ADDRESS);
        assert_eq!(valid.sub, "fixture-subject");
        assert!(valid.name.is_none());

        let with_secret = mock_exchange_with_secret("with_name", Some("synthetic-desktop-secret")).unwrap();
        assert_eq!(with_secret.email, DEMO_ADDRESS);
        assert_eq!(with_secret.name.as_deref(), Some("Fixture User"));

        assert_eq!(mock_exchange("denied"), Err(Failure::Denied));
        for invalid in [
            "wrong_nonce",
            "wrong_audience",
            "wrong_issuer",
            "expired",
            "unverified_email",
            "bad_token",
        ] {
            assert_eq!(
                mock_exchange(invalid),
                Err(Failure::TokenRejected),
                "{invalid}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn dpapi_store_roundtrips_rejects_corruption_and_preserves_signed_in_on_close() {
        let dir = std::env::temp_dir().join(format!("libravion-gid-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let store = dir.join("google-identity.dpapi");

        let host = Host::new(false, client_id(DEMO_CLIENT));
        host.attach_store(store.clone());
        let (ticket, _, _) = host.begin().unwrap();
        host.complete(
            ticket,
            Ok(VerifiedIdentity {
                sub: "sub-123".to_owned(),
                email: DEMO_ADDRESS.to_owned(),
                name: Some("Tester".to_owned()),
                verified_at: now_secs(),
            }),
        );
        assert!(store.is_file());
        let raw_bytes = std::fs::read(&store).unwrap();
        assert!(
            !String::from_utf8_lossy(&raw_bytes).contains(DEMO_ADDRESS),
            "DPAPI blob must not store plaintext email"
        );

        // Reload in a fresh Host instance.
        let reloaded = Host::new(false, client_id(DEMO_CLIENT));
        reloaded.attach_store(store.clone());
        assert_eq!(
            reloaded.view().unwrap(),
            View::SignedIn {
                email: DEMO_ADDRESS.to_owned(),
                name: Some("Tester".to_owned()),
            }
        );

        // Normal window close must keep SignedIn intact.
        reloaded.cancel_waiting_on_close();
        assert!(matches!(reloaded.view().unwrap(), View::SignedIn { .. }));

        // Explicit sign-out removes the DPAPI store file.
        assert_eq!(reloaded.clear().unwrap(), View::Ready);
        assert!(!store.exists());

        // Window close while Waiting cancels the in-flight attempt back to Ready.
        let (_, _, _) = reloaded.begin().unwrap();
        assert_eq!(reloaded.view().unwrap(), View::Waiting);
        reloaded.cancel_waiting_on_close();
        assert_eq!(reloaded.view().unwrap(), View::Ready);

        // Corrupted file fails closed to Ready.
        std::fs::write(&store, b"not-valid-dpapi-ciphertext").unwrap();
        let corrupt = Host::new(false, client_id(DEMO_CLIENT));
        corrupt.attach_store(store.clone());
        assert_eq!(corrupt.view().unwrap(), View::Ready);

        let _ = std::fs::remove_dir_all(&dir);
    }
}

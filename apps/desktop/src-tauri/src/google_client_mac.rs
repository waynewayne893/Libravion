//! Desktop OAuth setup is separate from sign-in. Only a public client ID can
//! cross this boundary. A native, cancel-first confirmation binds that exact
//! ID to this workspace, with a distinct OS profile key for each client.
use super::{Attempt, ClientId, Host, View};
use crate::{only_main_window, Core, Ipc};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use tauri::{State, WebviewWindow};

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Request {
    Inspect {},
    Set {
        #[serde(rename = "clientId")]
        client_id: String,
    },
    ImportDesktop {},
    Remove {},
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Receipt {
    editable: bool,
    changed: bool,
    view: View,
}

fn public_id(value: &str) -> Option<ClientId> {
    if value.len() > 186 || value.trim() != value {
        return None;
    }
    let prefix = value.strip_suffix(".apps.googleusercontent.com")?;
    let (project, app) = prefix.split_once('-')?;
    if project.is_empty()
        || !project.bytes().all(|b| b.is_ascii_digit())
        || app.is_empty()
        || !app.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return None;
    }
    super::client_id(value)
}

// A user-chosen Google Desktop client export stays in the native process.
// Deserialize only the public identifier. Ignore every endpoint in the file.
fn desktop_export(bytes: &[u8]) -> Option<ClientId> {
    #[derive(Deserialize)]
    struct Desktop { client_id: String }
    #[derive(Deserialize)]
    struct Export { installed: Desktop, web: Option<serde::de::IgnoredAny> }
    if bytes.len() > 32768 { return None; }
    let data = serde_json::from_slice::<Export>(bytes).ok()?;
    if data.web.is_some() { return None; }
    public_id(&data.installed.client_id)
}

fn choose_public_id() -> Ipc<Option<String>> {
    use objc2_app_kit::NSOpenPanel;
    use objc2_foundation::{MainThreadMarker, NSString};
    use std::io::Read;
    use std::os::unix::fs::OpenOptionsExt;
    let panel = NSOpenPanel::openPanel(MainThreadMarker::new().ok_or("请在主窗口操作")?);
    panel.setCanChooseDirectories(false);
    panel.setCanChooseFiles(true);
    panel.setCanCreateDirectories(false);
    panel.setAllowsMultipleSelection(false);
    panel.setResolvesAliases(false);
    panel.setCanDownloadUbiquitousContents(false);
    panel.setMessage(Some(&NSString::from_str(
        "选择从 Google Cloud 下载的桌面应用 JSON。仅导入公开客户端 ID，核对后再保存。"
    )));
    if panel.runModal() != 1 { return Ok(None); }
    let url = panel.URL().filter(|u| u.isFileURL()).ok_or("请选择本地 JSON 文件")?;
    let path = PathBuf::from(url.path().ok_or("无法选择文件")?.to_string());
    if !path.extension().is_some_and(|s| s.eq_ignore_ascii_case("json")) {
        return Err("请选择桌面应用 JSON 文件".into());
    }
    let file = std::fs::OpenOptions::new().read(true)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
        .open(path).map_err(|_| "无法打开所选文件")?;
    if !file.metadata().is_ok_and(|m| m.is_file() && m.len() <= 32768) {
        return Err("请选择 32 KiB 以内的本机桌面客户端配置".into());
    }
    let mut bytes = Vec::with_capacity(32769);
    let result = file.take(32769).read_to_end(&mut bytes);
    let id = result.ok().and_then(|_| desktop_export(&bytes));
    bytes.fill(0);
    let id = id.ok_or("请检查是否为 Google 桌面应用配置")?;
    Ok(Some(id.as_str().to_owned()))
}

fn scoped_path(base: &Path, id: &ClientId) -> PathBuf {
    let key = Sha256::digest(id.as_str().as_bytes());
    let suffix = key
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    base.with_file_name(format!("google-desktop-{suffix}.keychain"))
}

impl Host {
    // Called once, before attach_store. Do not touch Keychain for an
    // unconfigured, offline or invalid workspace.
    pub(crate) fn restore_desktop_client(&self, db: &Connection, base: PathBuf) -> PathBuf {
        if self.blocked || self.client.is_some() || crate::provider_stats::no_provider_mode() {
            return base;
        }
        let raw = db.query_row(
            "SELECT public_id FROM google_desktop_client WHERE slot=1 AND length(CAST(public_id AS BLOB)) <= 186",
            [], |r| r.get::<_, String>(0),
        );
        if let Some(id) = raw.ok().as_deref().and_then(public_id) {
            if let Ok(mut state) = self.state.lock() {
                if state.view == View::NotConfigured && state.ticket == 0 {
                    let path = scoped_path(&base, &id);
                    state.local_client = Some(id);
                    state.view = View::Ready;
                    return path;
                }
            }
        }
        base
    }

    fn may_edit_client(&self, s: &Attempt) -> bool {
        !self.blocked
            && !crate::provider_stats::no_provider_mode()
            && self.client.is_none()
            && matches!(
                s.view,
                View::NotConfigured | View::Ready | View::Failed { .. }
            )
    }

    fn receipt(&self, changed: bool) -> Ipc<Receipt> {
        let s = self.state.lock().map_err(|_| "账户暂不可用")?;
        Ok(Receipt {
            editable: self.may_edit_client(&s),
            changed,
            view: s.view.clone(),
        })
    }

    fn prepare(&self, request: Request) -> Ipc<Change> {
        let state = self.state.lock().map_err(|_| "账户暂不可用")?;
        if !self.may_edit_client(&state) {
            return Err("当前不能更改客户端".into());
        }
        let choice = match request {
            Request::Set { client_id } if state.local_client.is_none() => {
                Some(public_id(&client_id).ok_or("请使用 Google 桌面客户端 ID")?)
            }
            Request::Remove {} if state.local_client.is_some() => None,
            _ => return Err("请先核对当前配置".into()),
        };
        Ok(Change {
            ticket: state.ticket,
            choice,
        })
    }

    fn apply_confirmed(&self, db: &Connection, change: Change) -> Ipc<Receipt> {
        let mut path = self.store_path.lock().map_err(|_| "账户存储暂不可用")?;
        let base = path
            .as_ref()
            .ok_or("账户存储暂不可用")?
            .with_file_name("google-identity.keychain");
        let mut state = self.state.lock().map_err(|_| "账户暂不可用")?;
        // A sign-in, another settings change, or even a cancelled login
        // during the native prompt invalidates the original decision.
        if !self.may_edit_client(&state) || state.ticket != change.ticket {
            return Err("账户已变更，请重新核对".into());
        }
        let next = state.ticket.checked_add(1).ok_or("账户暂不可用")?;
        let saved = match (&change.choice, &state.local_client) {
            (Some(id), None) => db.execute(
                "INSERT INTO google_desktop_client(slot,public_id) VALUES (1, ?1)",
                [id.as_str()],
            ),
            (None, Some(previous)) => db.execute(
                "DELETE FROM google_desktop_client WHERE slot=1 AND public_id=?1",
                [previous.as_str()],
            ),
            _ => return Err("客户端配置已变化".into()),
        };
        if !matches!(saved, Ok(1)) {
            return Err("未能保存配置，请先检查本机存储".into());
        }
        *path = Some(
            change
                .choice
                .as_ref()
                .map_or_else(|| base.clone(), |id| scoped_path(&base, id)),
        );
        state.ticket = next;
        state.local_client = change.choice;
        state.view = if state.local_client.is_some() {
            View::Ready
        } else {
            View::NotConfigured
        };
        Ok(Receipt {
            editable: true,
            changed: true,
            view: state.view.clone(),
        })
    }
}

struct Change {
    ticket: u64,
    choice: Option<ClientId>,
}

#[tauri::command]
pub(crate) async fn google_client_preferences(
    window: WebviewWindow,
    host: State<'_, Host>,
    core: State<'_, Core>,
    request: Request,
) -> Ipc<Receipt> {
    only_main_window(&window)?;
    if matches!(request, Request::Inspect {}) {
        return host.receipt(false);
    }
    let _guard = core.updates.begin_agent_operation()?;
    let change = if matches!(request, Request::ImportDesktop {}) {
        let before = {
            let state = host.state.lock().map_err(|_| "账户暂不可用")?;
            if !host.may_edit_client(&state) || state.local_client.is_some() {
                return Err("请先核对当前配置".into());
            }
            state.ticket
        };
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        window.run_on_main_thread(move || { let _ = tx.send(choose_public_id()); })
            .map_err(|_| "无法打开文件选择窗口")?;
        let choice = tauri::async_runtime::spawn_blocking(move || rx.recv())
            .await.map_err(|_| "无法获取选择结果")?.map_err(|_| "选择已中断")??;
        let Some(client_id) = choice else { return host.receipt(false) };
        let change = host.prepare(Request::Set { client_id })?;
        if change.ticket != before { return Err("账户已变更，请重新核对".into()); }
        change
    } else {
        host.prepare(request)?
    };
    let (title, detail, button) = if let Some(id) = &change.choice {
        ("保存 Google 桌面客户端 ID？", format!(
            "仅使用你信任的桌面应用。请核对完整的公开 ID。\n\n{}\n\n仅保存在本机，不发起登录，不改变 Agent 授权。", id.as_str()),
            "保存到本机")
    } else {
        (
            "移除本机 Google 桌面客户端 ID？",
            "移除后需重新配置才能登录主账户，不影响项目和 Agent。".to_owned(),
            "移除配置",
        )
    };
    let (reply, result) = std::sync::mpsc::sync_channel(1);
    window
        .run_on_main_thread(move || {
            let _ = reply.send(crate::mac_desktop::dialog(title, &detail, Some(button)));
        })
        .map_err(|_| "无法显示确认窗口")?;
    let confirmed = tauri::async_runtime::spawn_blocking(move || result.recv().unwrap_or(false))
        .await
        .map_err(|_| "未能核对操作")?;
    if !confirmed {
        return host.receipt(false);
    }
    host.apply_confirmed(&core.db()?.0, change)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Store;
    const ID: &str = "12345678-testonly123.apps.googleusercontent.com";
    fn fixture() -> (Host, Store) {
        let db = Store::open(Path::new(":memory:")).unwrap();
        let host =
            Host::new_with_secret(false, None, super::super::client_secret("fixture-unused"));
        *host.store_path.lock().unwrap() =
            Some(PathBuf::from("/synthetic/google-identity.keychain"));
        (host, db)
    }

    fn save() -> Request {
        Request::Set {
            client_id: ID.to_owned(),
        }
    }

    #[test]
    fn desktop_export_accepts_only_installed_public_identity() {
        let desktop = serde_json::json!({"client_id":ID,"client_secret":"SYNTHETIC_PRIVATE",
            "token_uri":"https://untrusted.invalid","redirect_uris":["http://localhost"]});
        let parse = |v: serde_json::Value| desktop_export(&serde_json::to_vec(&v).unwrap());
        assert_eq!(parse(serde_json::json!({"installed":desktop})).unwrap().as_str(), ID);
        assert!(parse(serde_json::json!({"web":desktop})).is_none());
        assert!(parse(serde_json::json!({"installed":desktop,"web":desktop})).is_none());
        assert!(parse(serde_json::json!({"installed":{"client_id":"wrong"}})).is_none());
        assert!(desktop_export(&[b' ';32769]).is_none());
        assert!(serde_json::from_str::<Request>(r#"{"op":"importDesktop","path":"untrusted"}"#).is_err());
    }

    #[test]
    fn desktop_client_is_public_only_and_separate_from_sign_in() {
        let (host, db) = fixture();
        assert_eq!(host.view().unwrap(), View::NotConfigured);
        assert!(host.begin().is_err());
        let change = host.prepare(save()).unwrap();
        assert_eq!(host.view().unwrap(), View::NotConfigured);
        let receipt = host.apply_confirmed(&db.0, change).unwrap();
        assert!(receipt.changed && receipt.editable);
        assert_eq!(receipt.view, View::Ready);
        assert!(!serde_json::to_string(&receipt).unwrap().contains(ID));
        assert!(!host.login_in_progress());
        let base = PathBuf::from("/synthetic/google-identity.keychain");
        let reloaded = Host::new(false, None);
        let path = reloaded.restore_desktop_client(&db.0, base.clone());
        assert_eq!(Some(path.clone()), *host.store_path.lock().unwrap());
        assert_ne!(base, path);
        assert_ne!(
            scoped_path(&base, &public_id(&ID.replace("12345678", "9")).unwrap()),
            path
        );
        let (_, client, secret) = host.begin().unwrap();
        assert_eq!(client.as_str(), ID);
        assert!(secret.is_none());
        assert!(host.prepare(Request::Remove {}).is_err());
        host.cancel_waiting_on_close();
        assert_eq!(host.view().unwrap(), View::Ready);
        let remove = host.prepare(Request::Remove {}).unwrap();
        assert_eq!(
            host.apply_confirmed(&db.0, remove).unwrap().view,
            View::NotConfigured
        );
        let clean = Host::new(false, None);
        assert_eq!(clean.restore_desktop_client(&db.0, base.clone()), base);
        assert!(clean.begin().is_err());
    }

    #[test]
    fn desktop_client_stale_permission_cannot_remove_or_replace() {
        let (host, db) = fixture();
        let first = host.prepare(save()).unwrap();
        let second = host.prepare(save()).unwrap();
        host.apply_confirmed(&db.0, first).unwrap();
        assert!(host.apply_confirmed(&db.0, second).is_err());
        assert!(host.prepare(save()).is_err());
        let late = host.prepare(Request::Remove {}).unwrap();
        host.begin().unwrap();
        host.cancel_waiting_on_close();
        assert!(host.apply_confirmed(&db.0, late).is_err());
        assert_eq!(host.view().unwrap(), View::Ready);
        let remove = host.prepare(Request::Remove {}).unwrap();
        db.0.execute("DELETE FROM google_desktop_client", [])
            .unwrap();
        assert!(host.apply_confirmed(&db.0, remove).is_err());
        assert_eq!(host.view().unwrap(), View::Ready);
        host.state.lock().unwrap().view = View::SignedIn {
            email: "a@example.invalid".into(),
            name: None,
        };
        assert!(host.prepare(Request::Remove {}).is_err());
    }

    #[test]
    fn desktop_client_invalid_values_deployments_and_offline_are_closed() {
        let (host, db) = fixture();
        for raw in [
            "",
            "secret",
            "a-b.apps.googleusercontent.com",
            "1-.apps.googleusercontent.com",
            "1-a.apps.googleusercontent.com.evil",
            "1-a.apps.googleusercontent.com\n",
            "1-a@b.apps.googleusercontent.com",
            &format!("1-{}.apps.googleusercontent.com", "x".repeat(170)),
        ] {
            assert!(host
                .prepare(Request::Set {
                    client_id: raw.into()
                })
                .is_err());
        }
        for bad in [
            r#"{"op":"remove","secret":"bad"}"#,
            r#"{"op":"set","clientId":"x","clientSecret":"bad"}"#,
        ] {
            assert!(serde_json::from_str::<Request>(bad).is_err());
        }
        let pinned = Host::new(false, public_id(ID));
        assert!(!pinned.receipt(false).unwrap().editable);
        assert!(pinned.prepare(save()).is_err());
        assert!(Host::new(true, None).prepare(save()).is_err());
        db.0.execute("DROP TABLE google_desktop_client", [])
            .unwrap();
        let change = host.prepare(save()).unwrap();
        assert!(host.apply_confirmed(&db.0, change).is_err());
        assert_eq!(host.view().unwrap(), View::NotConfigured);
    }
}

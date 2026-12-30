//! Only Libravion's verified Google display summary enters this service.
//! OIDC access/refresh tokens and Agent credentials have no storage fields.
use super::*;
use security_framework::passwords::{
    delete_generic_password, get_generic_password, set_generic_password,
};
use sha2::{Digest, Sha256};

const SERVICE: &str = "com.libravion.desktop.personal.google.identity.v1";

fn account(path: &Path) -> io::Result<String> {
    let identity = crate::project_folder::darwin_directory_identity(
        path.parent()
            .ok_or_else(|| io::Error::other("missing workspace"))?,
    )
    .map_err(io::Error::other)?;
    let mut digest = Sha256::new();
    digest.update(identity.volume_uuid.as_bytes());
    digest.update(identity.inode.to_be_bytes());
    digest.update(path.as_os_str().as_encoded_bytes());
    Ok(digest
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

pub(super) fn save_identity(path: &Path, id: &VerifiedIdentity) -> io::Result<()> {
    if !validate_identity(id) || crate::provider_stats::no_provider_mode() {
        return Err(io::Error::other("Google profile unavailable"));
    }
    let bytes = serde_json::to_vec(id).map_err(io::Error::other)?;
    if bytes.len() as u64 > STORE_LIMIT {
        return Err(io::Error::other("Google profile too large"));
    }
    set_generic_password(SERVICE, &account(path)?, &bytes)
        .map_err(|_| io::Error::other("Keychain unavailable"))
}
pub(super) fn load_identity(path: &Path) -> Option<VerifiedIdentity> {
    if crate::provider_stats::no_provider_mode() {
        return None;
    }
    let bytes = get_generic_password(SERVICE, &account(path).ok()?).ok()?;
    if bytes.len() as u64 > STORE_LIMIT {
        return None;
    }
    let id: VerifiedIdentity = serde_json::from_slice(&bytes).ok()?;
    validate_identity(&id).then_some(id)
}
pub(super) fn clear_profile(path: &Path) -> Result<(), &'static str> {
    if crate::provider_stats::no_provider_mode() {
        return Err("离线模式不修改主账户。");
    }
    let key = account(path).map_err(|_| "无法确认主账户数据目录。")?;
    match delete_generic_password(SERVICE, &key) {
        Ok(()) => Ok(()),
        Err(e) if e.code() == -25300 => Ok(()), // errSecItemNotFound
        Err(_) => Err("无法从本机钥匙串清除主账户，请重试。"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mac_identity_scope_is_workspace_specific_without_keychain_io() {
        let dir = std::env::temp_dir().join(format!("lb-google-scope-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let name = dir.join("profile");
        let a = account(&name).unwrap();
        assert_eq!(a, account(&name).unwrap());
        assert_ne!(a, account(&dir.join("other")).unwrap());
        assert!(!a.contains("profile"));
        let summary = VerifiedIdentity {
            sub: "fixture".into(),
            email: "fixture@example.invalid".into(),
            name: None,
            verified_at: 42,
        };
        let fields = serde_json::to_value(summary).unwrap();
        assert!(fields
            .as_object()
            .unwrap()
            .keys()
            .all(|k| matches!(k.as_str(), "sub" | "email" | "name" | "verified_at")));
        std::fs::remove_dir(dir).unwrap();
    }
}

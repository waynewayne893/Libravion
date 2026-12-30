//! Mounted, read-only app bundles must never adopt the installed workspace.
//! This is a launch constraint, not a profile selector exposed to WebKit.
use super::{owned_dir, read_record, Profile, Upgrade, MARKER};
use crate::Result;
use std::{
    fs::{File, Permissions},
    os::unix::fs::{MetadataExt, PermissionsExt},
    path::Path,
    sync::Mutex,
};
use tempfile::TempDir;

pub(super) struct Preview {
    scratch: Mutex<Option<TempDir>>,
    parent: File,
    workspace: File,
}

pub(super) fn read_only(exe: &Path) -> Result<bool> {
    let flags = crate::mac_environment::volume(&File::open(exe)?)?.f_flags;
    Ok(flags & libc::MNT_RDONLY as u32 != 0)
}

pub(super) fn start() -> Result<Profile> {
    start_under(Path::new("/private/tmp"))
}

fn start_under(root: &Path) -> Result<Profile> {
    let scratch = tempfile::Builder::new()
        .prefix(&format!("libravion-image-{}-", std::process::id()))
        .permissions(Permissions::from_mode(0o700))
        .tempdir_in(root)?;
    owned_dir(scratch.path())?;
    let parent = File::open(scratch.path())?;
    let mut profile = Profile::attach(scratch.path())?;
    profile.upgrade = Upgrade::Isolated;
    profile.preview = Some(Preview {
        scratch: Mutex::new(Some(scratch)),
        parent,
        workspace: File::open(&profile.root)?,
    });
    Ok(profile)
}

fn same_file(a: &File, b: &File) -> Result<bool> {
    let a = a.metadata()?;
    let b = b.metadata()?;
    Ok(a.dev() == b.dev() && a.ino() == b.ino())
}

impl Preview {
    fn owns(&self, dir: &Path, profile: &Profile) -> Result<bool> {
        owned_dir(dir)?;
        owned_dir(&profile.root)?;
        if profile.root.parent() != Some(dir)
            || !same_file(&File::open(dir)?, &self.parent)?
            || !same_file(&File::open(&profile.root)?, &self.workspace)?
        {
            return Ok(false);
        }
        for item in std::fs::read_dir(dir)? {
            if item?.path() != profile.root {
                return Ok(false);
            }
        }
        let marker = read_record(&profile.root.join(MARKER), &profile.identity)?;
        same_file(&marker, &profile._lock)
    }

    // Never delete by prefix, recover another process's stale temp directory
    // or follow a replacement. The installed and test profiles have no guard.
    pub(super) fn finish(&self, profile: &Profile) {
        let Ok(mut slot) = self.scratch.lock() else {
            return;
        };
        let Some(dir) = slot.take() else { return };
        if self.owns(dir.path(), profile).unwrap_or(false) {
            let _ = dir.close();
        } else {
            let _ = dir.keep();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mac_desktop as desktop;
    use std::{fs, process::Command};

    #[test]
    fn mounted_image_session_owns_only_new_data_and_vetoes_live_operations() -> Result<()> {
        const CHILD: &str = "LIBRAVION_TEST_IMAGE_LAUNCH";
        if std::env::var_os(CHILD).is_none() {
            let home = tempfile::tempdir_in("/private/tmp")?;
            let status = Command::new(std::env::current_exe()?)
                .args(["--exact", "mac_desktop::image::tests::mounted_image_session_owns_only_new_data_and_vetoes_live_operations"])
                .env(CHILD, "1")
                .env("HOME", home.path())
                .env_remove("LIBRAVION_GUI_NO_PROVIDER")
                .env_remove("LIBRAVION_DATA_ROOT")
                .env(desktop::B1, "1")
                .status()?;
            assert!(status.success());
            assert!(!home
                .path()
                .join("Library/Application Support")
                .join(desktop::PROFILE)
                .exists());
            return Ok(());
        }
        assert!(read_only(Path::new("/usr/bin/true"))?);
        let profile = start()?;
        assert!(read_only(&profile.root.join("absent-host")).is_err());
        let base = profile.root.parent().unwrap().to_path_buf();
        assert!(!read_only(&profile.root)?);
        assert!(!profile.approved());
        assert_eq!(profile.upgrade, Upgrade::Isolated);
        desktop::SESSION
            .set(profile)
            .map_err(|_| "unexpected prior profile")?;
        assert!(desktop::image_preview());
        assert!(desktop::installed_only().is_err());
        assert!(crate::provider_stats::no_provider_mode());
        assert!(desktop::temporary_webview());
        assert!(!desktop::permits_chat());
        assert_eq!(desktop::active(), Some(false));
        assert!(!desktop::next_launch());
        let data = crate::app_data::resolve_from_env(Path::new("/"))?;
        assert_eq!(data.data_root, base.join(desktop::PROFILE));
        assert_eq!(crate::mac_environment::snapshot(None)["offline"], true);
        // Match the host setup path, which creates this after resolving the profile.
        fs::create_dir_all(&data.workspace_dir)?;
        let db = crate::store::Store::open(&data.workspace_dir.join("workspace.sqlite3"))?;
        assert_eq!(db.schema_version(), crate::store::WORKSPACE_SCHEMA_VERSION);
        assert_eq!(crate::provider_stats::start_counts()["codex"], 0);
        drop(db);
        desktop::finish_preview();
        desktop::finish_preview();
        assert!(!base.exists());
        Ok(())
    }

    #[test]
    fn unexpected_sibling_or_replaced_workspace_stops_cleanup() -> Result<()> {
        let work = tempfile::tempdir_in("/private/tmp")?;
        let first = start_under(work.path())?;
        let sibling = first.root.parent().unwrap().join("unexpected");
        fs::write(&sibling, b"keep")?;
        first.preview.as_ref().unwrap().finish(&first);
        assert_eq!(fs::read(sibling)?, b"keep");
        assert!(first.root.exists());

        let replaced = start_under(work.path())?;
        let prior = work.path().join("prior");
        fs::rename(&replaced.root, &prior)?;
        fs::create_dir(&replaced.root)?;
        fs::set_permissions(&replaced.root, Permissions::from_mode(0o700))?;
        fs::rename(prior.join(MARKER), replaced.root.join(MARKER))?;
        replaced.preview.as_ref().unwrap().finish(&replaced);
        assert!(replaced.root.join(MARKER).exists());
        Ok(())
    }

    #[test]
    fn preview_cleanup_never_follows_a_replaced_guard_or_another_run() -> Result<()> {
        let work = tempfile::tempdir_in("/private/tmp")?;
        let first = start_under(work.path())?;
        let other = start_under(work.path())?;
        assert_ne!(first.root, other.root);
        let guard = first.root.join(MARKER);
        fs::rename(&guard, first.root.join("original"))?;
        super::super::create_record(&guard, &first.identity)?;
        first.preview.as_ref().unwrap().finish(&first);
        assert!(guard.exists());
        assert!(other.root.exists());
        other.preview.as_ref().unwrap().finish(&other);
        assert!(!other.root.exists());
        assert!(guard.exists());
        Ok(())
    }
}

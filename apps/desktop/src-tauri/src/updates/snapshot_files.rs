//! Verify the bytes which were actually published, while the update hold
//! still prevents application writes. The inventory is transient and never
//! adds user filenames, prompts or credential material to an update manifest.
use super::{sha256_file, Service};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

const CHANGED: &str = "更新前快照与工作区不一致，已取消安装并保留快照。";
type Inventory = BTreeMap<PathBuf, Option<(u64, String)>>;

fn live_exclusion(relative: &Path) -> bool {
    if relative == Path::new("native-preview/antigravity-home/agy-host.lock") {
        return true;
    }
    if relative.components().count() != 1 {
        return false;
    }
    relative == Path::new("runtime")
        || relative == Path::new("workspace.sqlite3")
        || relative
            .as_os_str()
            .as_encoded_bytes()
            .starts_with(b"workspace.sqlite3-")
}

fn directory(path: &Path) -> Result<(), String> {
    let meta = fs::symlink_metadata(path).map_err(|_| CHANGED)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes()
            & windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT
            != 0
        {
            return Err(CHANGED.into());
        }
    }
    if !meta.is_dir() {
        return Err(CHANGED.into());
    }
    Ok(())
}

pub(super) fn check_layout(updater: &Path, id: &str) -> Result<(), String> {
    let mut path = updater.to_owned();
    directory(&path)?;
    for name in ["snapshots", id] {
        path.push(name);
        directory(&path)?;
    }
    super::ownership::regular(&path.join("snapshot.json"))?.ok_or(CHANGED)?;
    let workspace = path.join("workspace-v1");
    directory(&workspace)?;
    super::ownership::regular(&workspace.join("workspace.sqlite3"))?.ok_or(CHANGED)?;
    Ok(())
}

#[derive(Clone, Copy)]
enum Pass<'a> {
    Copy(&'a Path),
    Live,
    Published,
}

fn visit(root: &Path, relative: &Path, pass: Pass<'_>, out: &mut Inventory) -> Result<u32, String> {
    let mut count = 0_u32;
    let dir = root.join(relative);
    directory(&dir)?;
    for item in fs::read_dir(&dir).map_err(|_| CHANGED)? {
        let item = item.map_err(|_| CHANGED)?;
        let path = relative.join(item.file_name());
        // AGY's coordination lock can stay exclusively open. Skip exactly
        // that lock and the transient runtime/SQLite files in the live tree.
        let published = matches!(pass, Pass::Published);
        if (!published && live_exclusion(&path))
            || (published && path == Path::new("workspace.sqlite3"))
        {
            continue;
        }
        let meta = fs::symlink_metadata(item.path()).map_err(|_| CHANGED)?;
        if meta.is_dir() {
            if let Pass::Copy(to) = pass {
                fs::create_dir(to.join(&path)).map_err(|_| CHANGED)?;
            } else {
                out.insert(path.clone(), None);
            }
            count = count
                .checked_add(visit(root, &path, pass, out)?)
                .ok_or(CHANGED)?;
        } else if meta.is_file() {
            // Never open a hard link to the locked SQLite database.
            super::ownership::regular(&item.path())?.ok_or(CHANGED)?;
            count = count.checked_add(1).ok_or(CHANGED)?;
            if let Pass::Copy(to) = pass {
                let dest = to.join(&path);
                let bytes = fs::copy(item.path(), &dest).map_err(|_| CHANGED)?;
                if bytes != meta.len() {
                    return Err(CHANGED.into());
                }
                sync_copy(&dest)?;
            } else {
                out.insert(path, Some(sha256_file(&item.path()).map_err(|_| CHANGED)?));
            }
        } else if published {
            return Err(CHANGED.into());
        }
    }
    #[cfg(unix)]
    if let Pass::Copy(to) = pass {
        fs::File::open(to.join(relative))
            .and_then(|dir| dir.sync_all())
            .map_err(|_| "备份目录同步失败，已取消安装。")?;
    }
    Ok(count)
}

fn sync_copy(file: &Path) -> Result<(), String> {
    fs::OpenOptions::new()
        .read(true)
        .write(cfg!(windows))
        .open(file)
        .and_then(|file| file.sync_all())
        .map_err(|_| "备份文件同步失败，已取消安装。".to_string())
}

pub(super) fn copy(source: &Path, destination: &Path) -> Result<u32, String> {
    sync_copy(&destination.join("workspace.sqlite3"))?;
    visit(
        source,
        Path::new(""),
        Pass::Copy(destination),
        &mut Inventory::new(),
    )
}

impl Service {
    pub(super) fn verify_launch_snapshot(
        &self,
        kind: &str,
        from: &str,
        to: &str,
        snapshot: &str,
    ) -> Result<(), String> {
        if !matches!(kind, "install" | "rollback") || from != self.current_label || to == from {
            return Err(CHANGED.into());
        }
        let evidence = self.verify_snapshot_database(kind, from, to, snapshot)?;
        if evidence.manifest.persistence_version != Some(super::PERSISTENCE_FORMAT_VERSION)
            || evidence.manifest.db_user_version != crate::store::WORKSPACE_SCHEMA_VERSION
        {
            return Err(CHANGED.into());
        }
        let mut staged = Inventory::new();
        let mut live = Inventory::new();
        let count = visit(
            evidence.source.parent().ok_or(CHANGED)?,
            Path::new(""),
            Pass::Published,
            &mut staged,
        )?;
        visit(&self.workspace_dir, Path::new(""), Pass::Live, &mut live)?;
        if staged != live || count != evidence.manifest.copied_files {
            return Err(CHANGED.into());
        }
        Ok(())
    }
}

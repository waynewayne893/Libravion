//! Read the same DOS/PE offsets as scripts/package-windows-portable.ps1.
//! Machine type and a stable image are not evidence of publisher or login.
//! https://learn.microsoft.com/windows/win32/debug/pe-format
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::OnceLock,
};

pub(super) fn machine(input: &mut (impl Read + Seek)) -> Option<&'static str> {
    let mut dos = [0; 64];
    input.rewind().ok()?;
    input.read_exact(&mut dos).ok()?;
    let at = i32::from_le_bytes(dos[60..].try_into().ok()?);
    if &dos[..2] != b"MZ" || at < 64 {
        return None;
    }
    input.seek(SeekFrom::Start(at as u64)).ok()?;
    let mut pe = [0; 26];
    input.read_exact(&mut pe).ok()?;
    let word = |i: usize| u16::from_le_bytes([pe[i], pe[i + 1]]);
    // Signature, section table, executable (not a DLL), PE32+.
    let end = at as u64 + 24 + u64::from(word(20)) + 40 * u64::from(word(6));
    if &pe[..4] != b"PE\0\0"
        || !(1..=96).contains(&word(6))
        || word(20) < 112
        || word(22) & 0x2002 != 2
        || word(24) != 0x20b
        || end > input.seek(SeekFrom::End(0)).ok()?
    {
        return None;
    }
    match word(4) {
        0x8664 => Some("x86_64"),
        0xaa64 => Some("aarch64"),
        _ => None,
    }
}

// The Registry owns one program for its lifetime. Reopening the host
// establishes a new observation, never permission to start that program.
#[derive(PartialEq, Eq)]
pub(super) struct Program {
    path: PathBuf,
    sha256: [u8; 32],
}

#[derive(Default)]
pub(super) struct ImageBinding(OnceLock<Program>);

impl ImageBinding {
    pub(super) fn observe(
        &self,
        path: &Path,
        image: &mut (impl Read + Seek),
    ) -> std::io::Result<Option<&Program>> {
        image.rewind()?;
        let mut digest = Sha256::new();
        let mut buffer = [0; 64 * 1024];
        loop {
            let count = image.read(&mut buffer)?;
            if count == 0 {
                break;
            }
            digest.update(&buffer[..count]);
        }
        let sha256: [u8; 32] = digest.finalize().into();
        let first = self.0.get_or_init(|| Program {
            path: path.to_owned(),
            sha256,
        });
        Ok((first.path == path && first.sha256 == sha256).then_some(first))
    }
}

// The single workspace owner and the Codex registry lock serialize writers.
// This file is a local program preference. It cannot prove publisher,
// credentials, entitlement, account identity or permission to send a turn.
const CHOICE: &str = "codex-windows-program-v1";
const UNAVAILABLE: &str = "无法核对已确认的 Codex 程序，请检查本机应用数据目录后重试。";
pub(super) const CANCELLED: &str = "未确认运行 Codex。你可以在核对安装后重新连接。";

fn read_choice(root: &Path) -> Result<Option<Vec<u8>>, String> {
    let path = root.join(CHOICE);
    let Some(meta) = crate::updates::regular(&path).map_err(|_| UNAVAILABLE)? else {
        return Ok(None);
    };
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{
            FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ,
        };
        options
            .share_mode(FILE_SHARE_READ)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let file = options.open(&path).map_err(|_| UNAVAILABLE)?;
    #[cfg(windows)]
    crate::updates::single_file(&file).map_err(|_| UNAVAILABLE)?;
    let mut bytes = Vec::new();
    file.take(33)
        .read_to_end(&mut bytes)
        .map_err(|_| UNAVAILABLE)?;
    if meta.len() != bytes.len() as u64 || bytes.len() > 32 {
        return Err(UNAVAILABLE.into());
    }
    Ok(Some(bytes))
}

fn save_choice(root: &Path, value: &[u8; 32]) -> Result<(), String> {
    use std::{fs, io::Write, time::SystemTime};
    let dest = root.join(CHOICE);
    let nonce = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_err(|_| UNAVAILABLE)?;
    let tmp = root.join(format!(
        ".{CHOICE}-{}-{}.tmp",
        std::process::id(),
        nonce.as_nanos()
    ));
    let mut file = fs::File::create_new(&tmp).map_err(|_| UNAVAILABLE)?;
    let saved = file.write_all(value).and_then(|()| file.sync_all());
    drop(file);
    if saved.and_then(|()| fs::rename(&tmp, &dest)).is_err() {
        let _ = fs::remove_file(&tmp);
        return Err("无法保存本次程序确认，未启动 Codex。请检查可用空间和写入权限。".into());
    }
    crate::native_preview::sync_parent_dir(&dest).map_err(|_| UNAVAILABLE)?;
    if read_choice(root)?.as_deref() != Some(value.as_slice()) {
        return Err(UNAVAILABLE.into());
    }
    Ok(())
}

impl Program {
    fn fingerprint(&self, root: &Path) -> Result<[u8; 32], String> {
        let path = self.path.to_str().ok_or(UNAVAILABLE)?;
        if path.encode_utf16().count() > 1024
            || path.chars().any(|c| {
                c.is_control()
                    || matches!(c, '\u{061c}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}'
                | '\u{2060}'..='\u{206f}' | '\u{feff}')
            })
        {
            return Err("无法完整显示 Codex 路径。请使用官方安装位置。".into());
        }
        Ok(Sha256::new()
            .chain_update(b"Libravion Windows Codex program v1\0")
            .chain_update(root.to_str().ok_or(UNAVAILABLE)?)
            .chain_update([0])
            .chain_update(path)
            .chain_update([0])
            .chain_update(self.sha256)
            .finalize()
            .into())
    }

    pub(super) fn needs_confirmation(&self, root: &Path) -> Result<bool, String> {
        Ok(read_choice(root)?.as_deref() != Some(self.fingerprint(root)?.as_slice()))
    }

    pub(super) fn authorize(
        &self,
        root: &Path,
        confirm: impl FnOnce(&str) -> bool,
        recheck: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let key = self.fingerprint(root)?;
        let before = read_choice(root)?;
        let changed = before.as_deref() != Some(key.as_slice());
        if changed {
            let reason = if before.is_some() {
                "Codex 程序或位置与上次确认不符。"
            } else {
                "首次使用这个 Codex 程序。"
            };
            let hex: String = self.sha256.iter().map(|b| format!("{b:02x}")).collect();
            if !confirm(&format!(
                "{reason}请只允许你从官方渠道安装的版本。尚未核实发布者。\n\n{}\nWindows {} · SHA-256\n{hex}\n\n\
                 允许程序以当前用户身份运行、联网并访问本机文件吗？将记住本次选择，程序和位置不变时可自动连接。\n\
                 这次确认不授予发送消息或额外付费的权限。",
                self.path.display(), std::env::consts::ARCH
            )) { return Err(CANCELLED.into()); }
        }
        recheck()?;
        if read_choice(root)? != before {
            return Err("程序选择已变化，请重新核对 Codex。".into());
        }
        if changed {
            save_choice(root, &key)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn image(machine: u16) -> Vec<u8> {
        let mut data = vec![0; 512];
        data[..2].copy_from_slice(b"MZ");
        data[60] = 128;
        data[128..132].copy_from_slice(b"PE\0\0");
        data[132..134].copy_from_slice(&machine.to_le_bytes());
        data[134] = 1;
        data[148] = 240;
        data[150] = 2;
        data[152..154].copy_from_slice(&0x20bu16.to_le_bytes());
        data
    }

    #[test]
    fn machine_is_read_without_execution_and_rejects_truncated_or_non_program_headers() {
        let good = image(0x8664);
        assert_eq!(machine(&mut Cursor::new(&good)), Some("x86_64"));
        assert_eq!(machine(&mut Cursor::new(image(0xaa64))), Some("aarch64"));
        assert_eq!(machine(&mut Cursor::new(image(0x014c))), None);
        for size in [0, 63, 128, 152, 431] {
            assert_eq!(machine(&mut Cursor::new(&good[..size])), None);
        }
        for (index, value) in [
            (0, 0),
            (60, 0),
            (63, 255),
            (128, 0),
            (134, 0),
            (148, 0),
            (150, 0),
            (151, 0x20),
            (153, 1),
        ] {
            let mut bad = good.clone();
            bad[index] = value;
            assert_eq!(machine(&mut Cursor::new(bad)), None);
        }
    }

    #[test]
    fn drift_does_not_replace_an_earlier_observation() {
        let first = ImageBinding::default();
        let path = Path::new("用户 目录/codex.exe");
        let mut reader = Cursor::new(image(0x8664));
        assert!(first.observe(path, &mut reader).unwrap().is_some());
        assert!(first.observe(path, &mut reader).unwrap().is_some());
        assert!(first
            .observe(Path::new("other/codex.exe"), &mut reader)
            .unwrap()
            .is_none());
        reader.get_mut()[511] = 1;
        assert!(first.observe(path, &mut reader).unwrap().is_none());
        assert!(first.observe(path, &mut reader).unwrap().is_none());
    }

    #[test]
    fn reopening_requires_the_same_profile_path_and_image_and_never_confirms_on_discovery() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let path = root.join("中文 目录/codex.exe");
        let mut reader = Cursor::new(image(0x8664));
        let first = ImageBinding::default();
        let original = first.observe(&path, &mut reader).unwrap().unwrap();
        assert!(original.needs_confirmation(root).unwrap());
        assert_eq!(
            original
                .authorize(root, |_| false, || panic!())
                .unwrap_err(),
            CANCELLED
        );
        assert_eq!(std::fs::read_dir(root).unwrap().count(), 0);
        original
            .authorize(
                root,
                |prompt| {
                    assert!(prompt.contains(path.to_str().unwrap()));
                    assert!(prompt.contains("尚未核实发布者"));
                    assert!(prompt.contains("SHA-256"));
                    true
                },
                || Ok(()),
            )
            .unwrap();
        let stored = std::fs::read(root.join(CHOICE)).unwrap();
        assert_eq!(stored.len(), 32);
        let restarted = ImageBinding::default();
        let same = restarted.observe(&path, &mut reader).unwrap().unwrap();
        assert!(!same.needs_confirmation(root).unwrap());
        same.authorize(root, |_| panic!(), || Ok(())).unwrap();
        assert!(same
            .authorize(root, |_| panic!(), || Err("cancelled".into()))
            .is_err());
        let other = tempfile::tempdir().unwrap();
        std::fs::write(other.path().join(CHOICE), &stored).unwrap();
        assert!(same.needs_confirmation(other.path()).unwrap());
        let moved = ImageBinding::default();
        assert!(moved
            .observe(&root.join("新目录/codex.exe"), &mut reader)
            .unwrap()
            .unwrap()
            .needs_confirmation(root)
            .unwrap());
        reader.get_mut()[511] = 9;
        let updated = ImageBinding::default();
        let new = updated.observe(&path, &mut reader).unwrap().unwrap();
        assert!(new.needs_confirmation(root).unwrap());
        assert!(new
            .authorize(root, |_| true, || Err("changed".into()))
            .is_err());
        assert_eq!(std::fs::read(root.join(CHOICE)).unwrap(), stored);
        new.authorize(root, |prompt| prompt.contains("上次确认"), || Ok(()))
            .unwrap();
        assert!(original.needs_confirmation(root).unwrap());
        assert!(!new.needs_confirmation(root).unwrap());
    }

    #[test]
    fn changed_receipt_ambiguous_display_and_links_cannot_authorize() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let receipt = root.join(CHOICE);
        let bad = Program {
            path: PathBuf::from("prefix\u{202e}codex.exe"),
            sha256: [1; 32],
        };
        assert!(bad.authorize(root, |_| panic!(), || panic!()).is_err());
        let image = Program {
            path: PathBuf::from("codex.exe"),
            sha256: [1; 32],
        };
        assert!(image
            .authorize(
                root,
                |_| {
                    std::fs::write(&receipt, b"changed").unwrap();
                    true
                },
                || Ok(())
            )
            .is_err());
        assert_eq!(std::fs::read(&receipt).unwrap(), b"changed");
        assert!(image.needs_confirmation(root).unwrap());
        std::fs::write(&receipt, [0; 33]).unwrap();
        assert!(image.needs_confirmation(root).is_err());
        std::fs::write(&receipt, image.fingerprint(root).unwrap()).unwrap();
        std::fs::hard_link(&receipt, root.join("other")).unwrap();
        assert!(image.authorize(root, |_| panic!(), || panic!()).is_err());
    }
}

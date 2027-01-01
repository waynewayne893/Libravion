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

// One program choice per product and application profile. A matching program
// is never evidence of login, subscription, model eligibility or permission
// to send. Codex keeps its original v1 path and digest domain.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Product {
    Codex,
    Antigravity,
    MiniMax,
    DeepSeek,
}

impl Product {
    pub(super) fn label(self) -> &'static str {
        match self {
            Self::Codex => "Codex",
            Self::Antigravity => "Antigravity",
            Self::MiniMax => "MiniMax Code",
            Self::DeepSeek => "DeepSeek Harness",
        }
    }

    // Cheap refusal on first startup before reading a large Electron image.
    // This hint can never authorize a launch. Pinning compares the full digest.
    pub(super) fn has_choice(self, root: &Path) -> Result<bool, String> {
        Ok(read_choice(root, self)?.is_some_and(|bytes| bytes.len() == 32))
    }

    fn filename(self) -> &'static str {
        match self {
            Self::Codex => "codex-windows-program-v1",
            Self::Antigravity => "antigravity-windows-program-v1",
            Self::MiniMax => "minimax-windows-program-v1",
            Self::DeepSeek => "deepseek-windows-program-v1",
        }
    }
}

#[derive(Clone, PartialEq, Eq)]
pub(super) struct Program {
    product: Product,
    path: PathBuf,
    sha256: [u8; 32],
    payload: Option<Payload>,
}

#[derive(Clone, PartialEq, Eq)]
struct Payload {
    entry: PathBuf,
    source: PathBuf,
    sha256: [u8; 32],
}

fn digest(image: &mut (impl Read + Seek)) -> std::io::Result<[u8; 32]> {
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
    Ok(digest.finalize().into())
}

impl Program {
    pub(super) fn read(
        product: Product,
        path: &Path,
        file: &mut (impl Read + Seek),
    ) -> std::io::Result<Self> {
        Ok(Self {
            product,
            path: path.to_owned(),
            sha256: digest(file)?,
            payload: None,
        })
    }

    // Electron and Node launchers also bind the actual ASAR or entry script.
    pub(super) fn with_payload(
        mut self,
        entry: &Path,
        source: &Path,
        file: &mut (impl Read + Seek),
    ) -> std::io::Result<Self> {
        self.payload = Some(Payload {
            entry: entry.to_owned(),
            source: source.to_owned(),
            sha256: digest(file)?,
        });
        Ok(self)
    }
}

// The Codex registry also freezes its first observation until restart.
#[derive(Default)]
pub(super) struct ImageBinding(OnceLock<Program>);

impl ImageBinding {
    pub(super) fn observe(
        &self,
        path: &Path,
        image: &mut (impl Read + Seek),
    ) -> std::io::Result<Option<&Program>> {
        let candidate = Program::read(Product::Codex, path, image)?;
        let first = self.0.get_or_init(|| candidate.clone());
        Ok((first == &candidate).then_some(first))
    }
}

const UNAVAILABLE: &str = "无法核对已确认的程序，请检查本机应用数据目录后重试。";
pub(super) const CANCELLED: &str = "未确认运行此程序。你可以在核对安装后重新连接。";

fn read_choice(root: &Path, product: Product) -> Result<Option<Vec<u8>>, String> {
    let path = root.join(product.filename());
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

fn save_choice(root: &Path, product: Product, value: &[u8; 32]) -> Result<(), String> {
    use std::{fs, io::Write, time::SystemTime};
    let dest = root.join(product.filename());
    let nonce = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_err(|_| UNAVAILABLE)?;
    let tmp = root.join(format!(
        ".{}-{}-{}.tmp",
        product.filename(),
        std::process::id(),
        nonce.as_nanos()
    ));
    let mut file = fs::File::create_new(&tmp).map_err(|_| UNAVAILABLE)?;
    let saved = file.write_all(value).and_then(|()| file.sync_all());
    drop(file);
    if saved.and_then(|()| fs::rename(&tmp, &dest)).is_err() {
        let _ = fs::remove_file(&tmp);
        return Err("无法保存本次程序确认，未启动程序。请检查可用空间和写入权限。".into());
    }
    crate::native_preview::sync_parent_dir(&dest).map_err(|_| UNAVAILABLE)?;
    if read_choice(root, product)?.as_deref() != Some(value.as_slice()) {
        return Err(UNAVAILABLE.into());
    }
    Ok(())
}

fn displayable(path: &Path) -> Result<&str, String> {
    let path = path.to_str().ok_or(UNAVAILABLE)?;
    if path.encode_utf16().count() > 1024
        || path.chars().any(|c| {
            c.is_control()
                || matches!(c, '\u{061c}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}'
            | '\u{2060}'..='\u{206f}' | '\u{feff}')
        })
    {
        return Err("无法完整显示程序路径。请使用官方安装位置。".into());
    }
    Ok(path)
}

fn show_file(path: &Path, sha256: &[u8; 32]) -> String {
    let hex: String = sha256.iter().map(|b| format!("{b:02x}")).collect();
    format!("{}\nSHA-256  {hex}", path.display())
}

impl Program {
    fn fingerprint(&self, root: &Path) -> Result<[u8; 32], String> {
        let mut binding = Sha256::new()
            .chain_update(format!(
                "Libravion Windows {} program v1\0",
                self.product.label()
            ))
            .chain_update(root.to_str().ok_or(UNAVAILABLE)?)
            .chain_update([0])
            .chain_update(displayable(&self.path)?)
            .chain_update([0])
            .chain_update(self.sha256);
        match (self.product, &self.payload) {
            (Product::Codex | Product::Antigravity, None) => {}
            (Product::MiniMax | Product::DeepSeek, Some(payload)) => {
                for path in [&payload.entry, &payload.source] {
                    binding.update([0]);
                    binding.update(displayable(path)?);
                }
                binding.update([0]);
                binding.update(payload.sha256);
            }
            _ => return Err("未核对完整的启动文件，连接已暂停。".into()),
        }
        Ok(binding.finalize().into())
    }

    pub(super) fn needs_confirmation(&self, root: &Path) -> Result<bool, String> {
        Ok(read_choice(root, self.product)?.as_deref() != Some(self.fingerprint(root)?.as_slice()))
    }

    pub(super) fn authorize(
        &self,
        root: &Path,
        confirm: impl FnOnce(&str) -> bool,
        recheck: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let key = self.fingerprint(root)?;
        let before = read_choice(root, self.product)?;
        let changed = before.as_deref() != Some(key.as_slice());
        if changed {
            let reason = if before.is_some() {
                "程序或位置与上次确认不符。"
            } else {
                "首次使用这个程序。"
            };
            let mut files = show_file(&self.path, &self.sha256);
            if let Some(payload) = &self.payload {
                if payload.entry != payload.source {
                    files.push_str(&format!(
                        "\n\n启动入口\n{}\n\n完整归档\n",
                        payload.entry.display()
                    ));
                } else {
                    files.push_str("\n\n启动脚本\n");
                }
                files.push_str(&show_file(&payload.source, &payload.sha256));
            }
            let prompt = format!(
                "{} · Windows {}\n{reason}请只允许你从官方渠道安装的版本。尚未核实发布者。\n\n{files}\n\n\
                 允许程序以当前用户身份运行、联网并访问本机文件吗？将记住本次选择，已核对的文件和位置不变时可自动连接。\n\
                 这次确认不授予发送消息或额外付费的权限。",
                self.product.label(), std::env::consts::ARCH
            );
            if !confirm(&prompt) {
                return Err(CANCELLED.into());
            }
        }
        recheck()?;
        if read_choice(root, self.product)? != before {
            return Err("程序选择已变化，请重新核对本机程序。".into());
        }
        if changed {
            save_choice(root, self.product, &key)?;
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
        let stored = std::fs::read(root.join(Product::Codex.filename())).unwrap();
        assert_eq!(stored.len(), 32);
        let restarted = ImageBinding::default();
        let same = restarted.observe(&path, &mut reader).unwrap().unwrap();
        assert!(!same.needs_confirmation(root).unwrap());
        same.authorize(root, |_| panic!(), || Ok(())).unwrap();
        assert!(same
            .authorize(root, |_| panic!(), || Err("cancelled".into()))
            .is_err());
        let other = tempfile::tempdir().unwrap();
        std::fs::write(other.path().join(Product::Codex.filename()), &stored).unwrap();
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
        assert_eq!(
            std::fs::read(root.join(Product::Codex.filename())).unwrap(),
            stored
        );
        new.authorize(root, |prompt| prompt.contains("上次确认"), || Ok(()))
            .unwrap();
        assert!(original.needs_confirmation(root).unwrap());
        assert!(!new.needs_confirmation(root).unwrap());
    }

    #[test]
    fn an_acp_grant_is_specific_to_the_product_binary_and_secondary_file() {
        let base = tempfile::tempdir().unwrap();
        let root = base.path();
        let exe = root.join("官方 安装/program.exe");
        let file = root.join("入口/cli.js");
        let read = |product| Program::read(product, &exe, &mut Cursor::new(b"binary")).unwrap();
        let agy = read(Product::Antigravity);
        agy.authorize(root, |p| p.contains("Antigravity"), || Ok(()))
            .unwrap();
        assert!(!agy.needs_confirmation(root).unwrap());
        assert!(Product::Antigravity.has_choice(root).unwrap());
        assert!(!Product::Codex.has_choice(root).unwrap());
        let codex = read(Product::Codex);
        assert!(codex.needs_confirmation(root).unwrap());
        for product in [Product::MiniMax, Product::DeepSeek] {
            assert!(read(product).needs_confirmation(root).is_err());
            let pair = |path: &Path, bytes: &[u8]| {
                read(product)
                    .with_payload(path, path, &mut Cursor::new(bytes))
                    .unwrap()
            };
            let fresh = pair(&file, b"original");
            assert!(fresh.needs_confirmation(root).unwrap());
            fresh
                .authorize(
                    root,
                    |p| {
                        p.contains(product.label())
                            && p.contains("cli.js")
                            && p.matches("SHA-256").count() == 2
                    },
                    || Ok(()),
                )
                .unwrap();
            let changed = pair(&file, b"modified");
            assert!(changed.needs_confirmation(root).unwrap());
            assert!(changed.authorize(root, |_| false, || panic!()).is_err());
            assert!(!fresh.needs_confirmation(root).unwrap());
            assert!(pair(&root.join("another/cli.js"), b"original")
                .needs_confirmation(root)
                .unwrap());
            let updated = Program::read(product, &exe, &mut Cursor::new(b"new"))
                .unwrap()
                .with_payload(&file, &file, &mut Cursor::new(b"original"))
                .unwrap();
            assert!(updated.needs_confirmation(root).unwrap());
        }
        assert!(!agy.needs_confirmation(root).unwrap());
    }

    #[test]
    fn electron_choice_distinguishes_entry_from_its_archive_and_displays_both() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let archive = root.join("程序 目录").join("app.asar");
        let entry = archive.join("dsh/cli.js");
        let choice = |entry: &Path, source: &Path| {
            Program::read(
                Product::DeepSeek,
                &root.join("app.exe"),
                &mut Cursor::new(b"app"),
            )
            .unwrap()
            .with_payload(entry, source, &mut Cursor::new(b"package"))
            .unwrap()
        };
        let first = choice(&entry, &archive);
        first
            .authorize(
                root,
                |s| {
                    s.contains("完整归档")
                        && s.contains("cli.js")
                        && s.matches("app.asar").count() == 2
                        && s.matches("SHA-256").count() == 2
                },
                || Ok(()),
            )
            .unwrap();
        assert!(!first.needs_confirmation(root).unwrap());
        assert!(choice(&entry, &entry).needs_confirmation(root).unwrap());
        assert!(choice(&archive.join("other.js"), &archive)
            .needs_confirmation(root)
            .unwrap());
    }

    #[test]
    fn changed_receipt_ambiguous_display_and_links_cannot_authorize() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let receipt = root.join(Product::Codex.filename());
        let bad = Program {
            path: PathBuf::from("prefix\u{202e}codex.exe"),
            sha256: [1; 32],
            product: Product::Codex,
            payload: None,
        };
        assert!(bad.authorize(root, |_| panic!(), || panic!()).is_err());
        let image = Program {
            path: PathBuf::from("codex.exe"),
            sha256: [1; 32],
            product: Product::Codex,
            payload: None,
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

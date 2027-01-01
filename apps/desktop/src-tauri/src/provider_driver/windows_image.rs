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

// Remember the first observation in this host only. Comparing a full digest
// catches an in-place update even when both path and version are unchanged.
// There is no credential, approval or executable path in the IPC result.
#[derive(Default)]
pub(super) struct ImageBinding(OnceLock<(PathBuf, [u8; 32])>);

impl ImageBinding {
    pub(super) fn unchanged(
        &self,
        path: &Path,
        image: &mut (impl Read + Seek),
    ) -> std::io::Result<bool> {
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
        let observed = (path.to_owned(), digest.finalize().into());
        Ok(self.0.get_or_init(|| observed.clone()) == &observed)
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
        assert!(first.unchanged(path, &mut reader).unwrap());
        assert!(first.unchanged(path, &mut reader).unwrap());
        assert!(!first
            .unchanged(Path::new("other/codex.exe"), &mut reader)
            .unwrap());
        reader.get_mut()[511] = 1;
        assert!(!first.unchanged(path, &mut reader).unwrap());
        assert!(!first.unchanged(path, &mut reader).unwrap());
    }
}

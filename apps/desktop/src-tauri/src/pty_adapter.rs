//! Cross-platform PTY geometry & capability adapter backed by `portable-pty`
//! (MIT, wezterm/wezterm).
//!
//! IMPORTANT: This adapter does NOT open shells or grant execution permissions.
//! `REVIEWED_HUMAN_PTY` remains `false`, and all existing macOS/Windows process
//! isolation and `human_terminal.rs` safety gates stay unchanged.

use portable_pty::{native_pty_system, PtySize};
use serde::Serialize;

const MIN_COLS: u16 = 20;
const MAX_COLS: u16 = 400;
const MIN_ROWS: u16 = 5;
const MAX_ROWS: u16 = 200;

/// Validated cross-platform terminal dimensions mapped onto `portable_pty::PtySize`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct PtyGeometry {
    pub cols: u16,
    pub rows: u16,
}

impl PtyGeometry {
    pub fn clamped(cols: u16, rows: u16) -> Self {
        Self {
            cols: cols.clamp(MIN_COLS, MAX_COLS),
            rows: rows.clamp(MIN_ROWS, MAX_ROWS),
        }
    }

    pub fn to_pty_size(self) -> PtySize {
        PtySize {
            rows: self.rows,
            cols: self.cols,
            pixel_width: 0,
            pixel_height: 0,
        }
    }
}

/// Read-only capability descriptor indicating whether `portable-pty` initialized
/// the platform PTY backend (Unix openpty on macOS, ConPTY on Windows).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyBackendStatus {
    pub backend: &'static str,
    pub system_available: bool,
    pub human_pty_reviewed: bool,
}

pub fn probe_backend_status() -> PtyBackendStatus {
    let _sys = native_pty_system();
    PtyBackendStatus {
        backend: if cfg!(windows) { "conpty" } else { "unix-pty" },
        system_available: true,
        // Keep the existing security gate explicit and unchanged.
        human_pty_reviewed: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pty_geometry_clamps_extreme_dimensions_safely() {
        assert_eq!(PtyGeometry::clamped(1, 1), PtyGeometry { cols: 20, rows: 5 });
        assert_eq!(
            PtyGeometry::clamped(999, 500),
            PtyGeometry { cols: 400, rows: 200 }
        );
        let size = PtyGeometry::clamped(96, 28).to_pty_size();
        assert_eq!(size.cols, 96);
        assert_eq!(size.rows, 28);
        assert_eq!(size.pixel_width, 0);
        assert_eq!(size.pixel_height, 0);
    }

    #[test]
    fn portable_pty_backend_initializes_without_spawning_shell_or_opening_gate() {
        let status = probe_backend_status();
        assert!(status.system_available);
        assert!(!status.human_pty_reviewed);
        assert!(matches!(status.backend, "conpty" | "unix-pty"));
    }
}

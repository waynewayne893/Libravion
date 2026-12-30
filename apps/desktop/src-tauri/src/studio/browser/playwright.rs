//! Optional Playwright MCP / vendor browser probe. Missing tools fall back to
//! the isolated WebView; this module never installs packages or opens accounts.
use std::path::PathBuf;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DriverProbe {
    pub playwright_mcp: bool,
    pub vendor_chrome: bool,
    pub selected: &'static str,
}

pub fn probe() -> DriverProbe {
    let playwright_mcp = playwright_mcp_available();
    let vendor_chrome = vendor_chrome_available();
    let selected = if playwright_mcp {
        "playwright-mcp"
    } else {
        "isolated-webview"
    };
    DriverProbe {
        playwright_mcp,
        vendor_chrome,
        selected,
    }
}

fn playwright_mcp_available() -> bool {
    if let Some(path) = std::env::var_os("LIBRAVION_PLAYWRIGHT_MCP") {
        return PathBuf::from(path).is_file();
    }
    which("playwright-mcp")
}

fn vendor_chrome_available() -> bool {
    PathBuf::from("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome").is_file()
        || which("google-chrome")
        || which("chromium")
}

fn which(name: &str) -> bool {
    std::env::var_os("PATH")
        .map(|paths| {
            std::env::split_paths(&paths).any(|dir| {
                let candidate = dir.join(name);
                candidate.is_file()
            })
        })
        .unwrap_or(false)
}

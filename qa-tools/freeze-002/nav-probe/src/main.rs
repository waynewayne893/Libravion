// Independent macOS navigation allowlist probe for the platform-specific
// candidate. This build models #[cfg(not(windows))]: only tauri://localhost.
use url::Url;

const TRUSTED_ENTRY_ORIGINS: &[(&str, &str)] = &[("tauri", "localhost")];
const TRUSTED_ENTRY_PATHS: &[&str] = &["/", "/index.html"];

fn is_entry(url: &Url) -> bool {
    if !url.username().is_empty() || url.password().is_some() || url.port().is_some() {
        return false;
    }
    if url.query().is_some() || url.fragment().is_some() {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let scheme = url.scheme();
    TRUSTED_ENTRY_ORIGINS
        .iter()
        .any(|(trusted_scheme, trusted_host)| scheme == *trusted_scheme && host == *trusted_host)
        && TRUSTED_ENTRY_PATHS.contains(&url.path())
}

fn main() {
    let allow = [
        "tauri://localhost/",
        "tauri://localhost/index.html",
        "tauri://localhost/foo/../index.html",
    ];
    let deny = [
        "https://tauri.localhost/",
        "https://tauri.localhost/index.html",
        "https://tauri.localhost:443/index.html",
        "http://127.0.0.1:5173/",
        "https://example.org/",
        "tauri://localhost.example.org/",
        "tauri://localhost:443/index.html",
        "tauri://localhost:8443/index.html",
        "tauri://localhost/other.html",
        "tauri://user@localhost/",
        "tauri://localhost/?query",
        "tauri://localhost/#fragment",
        "tauri://localhost./",
        "tauri://127.0.0.1/",
        "tauri://[::1]/",
        "tauri:localhost/",
        "tauri://LOCALHOST/",
        "javascript:alert(1)",
        "about:blank",
        "file:///C:/example.txt",
    ];
    let mut violations = 0usize;
    println!("{{");
    println!("  \"platform\": \"macos-not-windows\",");
    println!("  \"allow\": [");
    for (i, raw) in allow.iter().enumerate() {
        let parsed = Url::parse(raw).expect(raw);
        let got = is_entry(&parsed);
        if !got {
            violations += 1;
        }
        println!(
            "    {{\"raw\":{:?},\"parsed\":{:?},\"got\":{}}}{}",
            raw,
            parsed.as_str(),
            got,
            if i + 1 == allow.len() { "" } else { "," }
        );
    }
    println!("  ],");
    println!("  \"deny\": [");
    for (i, raw) in deny.iter().enumerate() {
        match Url::parse(raw) {
            Ok(parsed) => {
                let got = is_entry(&parsed);
                if got {
                    violations += 1;
                }
                println!(
                    "    {{\"raw\":{:?},\"parsed\":{:?},\"got\":{}}}{}",
                    raw,
                    parsed.as_str(),
                    got,
                    if i + 1 == deny.len() { "" } else { "," }
                );
            }
            Err(_) => {
                println!(
                    "    {{\"raw\":{:?},\"parseError\":true,\"got\":false}}{}",
                    raw,
                    if i + 1 == deny.len() { "" } else { "," }
                );
            }
        }
    }
    println!("  ],");
    println!("  \"foreignWindowsOriginDenied\": {},", !is_entry(&Url::parse("https://tauri.localhost/").unwrap()));
    println!("  \"violations\": {violations}");
    println!("}}");
    if violations != 0 {
        std::process::exit(1);
    }
}

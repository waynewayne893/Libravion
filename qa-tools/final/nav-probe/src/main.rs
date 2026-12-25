// Independent navigation allowlist probe using the same url crate version as
// the candidate. The predicate is copied from the audited is_entry() rules so
// the candidate tree itself stays unmodified.

use url::Url;

const TRUSTED_ENTRY_ORIGINS: &[(&str, &str)] =
    &[("tauri", "localhost"), ("https", "tauri.localhost")];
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
        "https://tauri.localhost/",
        "https://tauri.localhost/index.html",
        "https://tauri.localhost:443/index.html",
        "https://tauri.localhost/index.html/../index.html",
        "tauri://localhost/foo/../index.html",
    ];
    let deny = [
        "http://127.0.0.1:5173/",
        "https://example.org/",
        "https://tauri.localhost.example.org/",
        "https://tauri.localhost:8443/index.html",
        "https://tauri.localhost/other.html",
        "file:///C:/example.txt",
        "data:text/html,hello",
        "tauri://localhost/other.html",
        "tauri://localhost/assets/index.js",
        "tauri://localhost.example.org/",
        "tauri://localhost:1234/",
        "tauri://user@localhost/",
        "tauri://:pass@localhost/",
        "tauri://localhost/?query",
        "tauri://localhost/#fragment",
        "tauri://localhost/?",
        "tauri://localhost/#",
        "http://tauri.localhost/",
        "tauri+http://localhost/",
        "https://tauri.localhost@evil.example/",
        "https://evil.example/tauri.localhost/",
        "https://tauri.localhost./",
        "javascript:alert(1)",
        "about:blank",
        "blob:tauri://localhost/",
        "tauri://LOCALHOST/",
        "tauri://LocalHost/index.html",
        "https://TAURI.LOCALHOST.example/",
        "tauri://127.0.0.1/",
        "tauri://[::1]/",
        "tauri://localhost.",
        "tauri://localhost",
        "tauri:///localhost/",
    ];

    let mut violations = 0usize;
    println!("{{");
    println!("  \"allow\": [");
    for (i, raw) in allow.iter().enumerate() {
        match Url::parse(raw) {
            Ok(parsed) => {
                let got = is_entry(&parsed);
                if !got {
                    violations += 1;
                }
                println!(
                    "    {{\"raw\":{:?},\"parsed\":{:?},\"got\":{},\"expect\":true}}{}",
                    raw,
                    parsed.as_str(),
                    got,
                    if i + 1 == allow.len() { "" } else { "," }
                );
            }
            Err(err) => {
                violations += 1;
                println!(
                    "    {{\"raw\":{:?},\"parseError\":{:?},\"expect\":true}}{}",
                    raw,
                    err.to_string(),
                    if i + 1 == allow.len() { "" } else { "," }
                );
            }
        }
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
                    "    {{\"raw\":{:?},\"parsed\":{:?},\"got\":{},\"expect\":false}}{}",
                    raw,
                    parsed.as_str(),
                    got,
                    if i + 1 == deny.len() { "" } else { "," }
                );
            }
            Err(_) => {
                println!(
                    "    {{\"raw\":{:?},\"parseError\":true,\"got\":false,\"expect\":false}}{}",
                    raw,
                    if i + 1 == deny.len() { "" } else { "," }
                );
            }
        }
    }
    println!("  ],");
    println!("  \"widening\": {{");
    println!("    \"macosBuildAllowsWindowsOrigin\": {},", is_entry(&Url::parse("https://tauri.localhost/").unwrap()));
    println!("    \"windowsBuildAllowsMacosOrigin\": {}", is_entry(&Url::parse("tauri://localhost/").unwrap()));
    println!("  }},");
    println!("  \"violations\": {violations}");
    println!("}}");
    if violations != 0 {
        std::process::exit(1);
    }
}

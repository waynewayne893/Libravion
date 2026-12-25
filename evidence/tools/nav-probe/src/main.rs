//! Independent adversarial probe of the candidate's navigation gate on macOS.
//!
//! `is_entry` and its two constants are included verbatim from the candidate
//! source (see is_entry_extracted.rs). This file contributes only the `Url`
//! type, the list of URLs and the oracle.
//!
//! Oracle for a macOS build: the gate accepts a URL if and only if the parsed
//! URL is exactly `tauri://localhost/` or `tauri://localhost/index.html`.
//! Anything else that is accepted is a violation.

use url::Url;

include!("is_entry_extracted.rs");

const ENTRY_DOCUMENTS: [&str; 2] = ["tauri://localhost/", "tauri://localhost/index.html"];

fn oracle(url: &Url) -> bool {
    ENTRY_DOCUMENTS.contains(&url.as_str())
}

fn main() {
    let cases: Vec<&str> = vec![
        // the platform origin this build serves
        "tauri://localhost/",
        "tauri://localhost/index.html",
        // the origin the other platform serves
        "https://tauri.localhost/",
        "https://tauri.localhost/index.html",
        "https://tauri.localhost:443/",
        "https://tauri.localhost:443/index.html",
        "http://tauri.localhost/",
        "http://tauri.localhost:80/index.html",
        // credentials on the trusted origin
        "tauri://user@localhost/",
        "tauri://user:pass@localhost/index.html",
        "tauri://:pass@localhost/",
        "tauri://@localhost/",
        "tauri://:@localhost/",
        // explicit ports
        "tauri://localhost:80/",
        "tauri://localhost:443/",
        "tauri://localhost:8443/index.html",
        "tauri://localhost:0/",
        "tauri://localhost:65536/",
        // query and fragment, including empty ones
        "tauri://localhost/?",
        "tauri://localhost/#",
        "tauri://localhost/?q=1",
        "tauri://localhost/#top",
        "tauri://localhost/index.html?",
        "tauri://localhost/index.html#",
        "tauri://localhost/index.html?v=1",
        "tauri://localhost/index.html#x",
        // non-entry paths on the trusted origin
        "tauri://localhost/other.html",
        "tauri://localhost/assets/index.js",
        "tauri://localhost/index.html/",
        "tauri://localhost/index.htmlx",
        "tauri://localhost/INDEX.HTML",
        "tauri://localhost/Index.html",
        "tauri://localhost/./",
        "tauri://localhost/./index.html",
        "tauri://localhost/foo/../index.html",
        "tauri://localhost/foo/..",
        "tauri://localhost/%2e%2e/index.html",
        "tauri://localhost/%2E%2E/",
        "tauri://localhost/%2F",
        "tauri://localhost/%2findex.html",
        "tauri://localhost//",
        "tauri://localhost///",
        "tauri://localhost//index.html",
        "tauri://localhost//evil.example/",
        "tauri://localhost/%5cevil.example/",
        "tauri://localhost/\\evil.example\\",
        "tauri://localhost/%00",
        "tauri://localhost/%20",
        "tauri://localhost/%69ndex.html",
        "tauri://localhost/%252e%252e/",
        // missing authority, missing slash, odd separators
        "tauri:localhost/",
        "tauri:/localhost/",
        "tauri://localhost",
        "tauri:///",
        "tauri://",
        "tauri:",
        "tauri:/",
        "tauri://localhost./",
        "tauri://localhost./index.html",
        "tauri://localhost../",
        "tauri://localhost%2e/",
        "tauri://localhost/",
        "tauri://localhos/",
        "tauri://localhost1/",
        "tauri://localhost-.example/",
        "tauri://xn--localhost/",
        // other hosts and address forms
        "tauri://127.0.0.1/",
        "tauri://127.1/",
        "tauri://0.0.0.0/",
        "tauri://[::1]/",
        "tauri://[::ffff:127.0.0.1]/",
        "tauri://[0:0:0:0:0:0:0:1]/index.html",
        "tauri://0x7f000001/",
        "tauri://2130706433/",
        "tauri://localhost.evil.example/",
        "tauri://evil.example/",
        "tauri://evil.example/tauri://localhost/",
        "tauri://evil.example/?tauri://localhost/",
        "tauri://localhost@evil.example/",
        "tauri://localhost:443@evil.example/",
        "tauri://evil.example\\@localhost/",
        "tauri://evil.example%5c@localhost/",
        "tauri://localhost%00.evil.example/",
        "tauri://localhost%09/",
        "tauri://localhost%0a/",
        "tauri://loc\talhost/",
        "tauri://loc\nalhost/",
        "tauri://loc alhost/",
        "tauri://localhost\t/",
        "tauri://ℓocalhost/",
        "tauri://lo\u{ad}calhost/",
        "tauri://lоcalhost/",
        "tauri://ⅼocalhost/",
        "tauri://①.example/",
        "tauri://localhost。/",
        "tauri://localhost。evil.example/",
        "tauri://ＬＯＣＡＬＨＯＳＴ/",
        // other schemes and scheme look-alikes
        "tauri+http://localhost/",
        "tauris://localhost/",
        "tauri0://localhost/",
        "x-tauri://localhost/",
        "tauri+foo://localhost/",
        "tauri.foo://localhost/",
        "Tauri://LOCALHOST/",
        "TAURI://LOCALHOST/index.html",
        "HTTPS://TAURI.LOCALHOST/",
        "file:///C:/example.txt",
        "file://localhost/",
        "file://localhost/tmp",
        "data:text/html,hello",
        "data:text/html;base64,PGI+aGk8L2I+",
        "javascript:alert(1)",
        "about:blank",
        "about:srcdoc",
        "blob:tauri://localhost/00000000-0000-0000-0000-000000000000",
        "blob:https://tauri.localhost/00000000-0000-0000-0000-000000000000",
        "http://127.0.0.1:5173/",
        "http://localhost:4173/",
        "http://localhost:5173/index.html",
        "https://example.org/",
        "https://example.org:443/",
        "https://tauri.localhost.example.org/",
        "https://tauri.localhost:9999/",
        "https://tauri.localhost/other.html",
        "https://tauri.localhost@evil.example/",
        "https://evil.example/tauri.localhost/",
        "https://tauri.localhost./",
        "https://tauri.localhost:8443/index.html",
        "wss://tauri.localhost/",
        "ws://localhost/",
        "ftp://localhost/",
        "mailto:a@b.example",
        "tel:+123",
        "chrome://settings/",
        "safari-extension://localhost/",
        "app://localhost/index.html",
        "asset://localhost/index.html",
        "tauri://localhost/index.html;params",
        "tauri://localhost/index.html,x",
        "tauri://localhost/index.html\\",
        "tauri://localhost\\index.html",
        "tauri:\\\\localhost\\index.html",
        "tauri://localhost\\",
        "\ttauri://localhost/",
        " tauri://localhost/",
        "tauri://localhost/ ",
        "tauri://localhost/\t",
        "tauri://localhost/index.html\n",
        "tauri://localhost/#/",
        "tauri://localhost/#index.html",
        "tauri://localhost/?/",
        "tauri://localhost/..",
        "tauri://localhost/../",
        "tauri://localhost/../index.html",
        "tauri://localhost/a/../../index.html",
        "tauri://localhost/a/.././index.html",
        "tauri://localhost/.hidden",
        "tauri://localhost/index.html%00",
        "tauri://localhost/%20index.html",
        "tauri://localhost/%C2%A0/",
    ];

    let mut accepted: Vec<String> = Vec::new();
    let mut violations = 0;
    let mut unparsable = 0;
    for case in &cases {
        match Url::parse(case) {
            Ok(url) => {
                let got = is_entry(&url);
                let want = oracle(&url);
                if got {
                    accepted.push(url.as_str().to_owned());
                }
                if got != want {
                    violations += 1;
                    println!("VIOLATION input={case:?} parsed={:?} accepted={got} oracle={want}", url.as_str());
                }
            }
            Err(_) => {
                // The gate takes an already parsed &Url, so a URL the parser
                // rejects can never reach it.
                unparsable += 1;
            }
        }
    }
    let distinct: std::collections::BTreeSet<&str> = accepted.iter().map(String::as_str).collect();
    let entry_ok = ENTRY_DOCUMENTS.iter().all(|d| distinct.contains(d));
    println!("cfg_windows={}", cfg!(windows));
    println!("cases={}", cases.len());
    println!("unparsable={unparsable}");
    println!("accepted_total={} distinct_accepted={}", accepted.len(), distinct.len());
    println!("distinct_accepted_urls={:?}", distinct);
    println!("entry_documents_accepted={entry_ok}");
    println!("TOTAL_VIOLATIONS={violations}");
    let ok = violations == 0 && entry_ok && distinct.len() == ENTRY_DOCUMENTS.len();
    std::process::exit(if ok { 0 } else { 1 });
}

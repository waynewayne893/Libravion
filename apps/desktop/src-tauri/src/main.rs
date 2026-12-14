#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{webview::NewWindowResponse, Url, WebviewUrl, WebviewWindowBuilder};

// This single-page application has no remote views or deep links.
fn is_entry(url: &Url) -> bool {
    matches!(
        url.as_str(),
        "https://tauri.localhost/" | "https://tauri.localhost/index.html"
    )
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = std::env::current_exe()?.parent().ok_or(std::io::Error::other("missing executable directory"))?.join("webview2-data");
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .data_directory(data_dir)
                .title("Libravion")
                .inner_size(1280.0, 800.0)
                .min_inner_size(800.0, 560.0)
                .center()
                .maximized(true)
                .use_https_scheme(true)
                .devtools(false)
                .disable_drag_drop_handler()
                .on_navigation(is_entry)
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .on_download(|_, _| false)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Libravion desktop host failed to start");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_entry_is_allowed() {
        for path in ["/", "/index.html"] {
            assert!(is_entry(&Url::parse(&format!("https://tauri.localhost{path}")).unwrap()));
        }
    }

    #[test]
    fn no_server_external_page_or_file_navigation() {
        for url in [
            "http://127.0.0.1:5173/",
            "http://localhost:4173/",
            "https://example.org/",
            "https://tauri.localhost.example.org/",
            "https://tauri.localhost:9999/",
            "https://tauri.localhost/other.html",
            "file:///C:/example.txt",
            "data:text/html,hello",
        ] {
            assert!(!is_entry(&Url::parse(url).unwrap()), "{url}");
        }
    }
}

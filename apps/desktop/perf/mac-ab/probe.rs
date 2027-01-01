// This module is compiled only into isolated, offline benchmark copies.
use super::*;

pub fn isolated() -> bool {
    use std::path::Path;
    let Some(root) = std::env::var_os("LIBRAVION_DATA_ROOT") else { return false };
    let dir = Path::new(&root);
    let Some(parent) = dir.parent() else { return false };
    provider_stats::no_provider_mode()
        && parent.parent() == Some(Path::new("/private/tmp"))
        && parent.file_name().is_some_and(|n| n.to_string_lossy().starts_with("lv686-ab-"))
        && parent.canonicalize().ok().as_deref() == Some(parent)
        && dir.file_name().is_some_and(|n| n == "com.libravion.desktop.personal")
        && parent.join("benchmark-only").is_file()
        && std::env::current_exe().is_ok_and(|p| p.ends_with("Contents/MacOS/Libravion"))
}

pub fn present(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    // An ordered, transparent, input-ignoring window, without activating the app.
    let panel = unsafe { &*(window.ns_window()? as *const objc2_app_kit::NSWindow) };
    use objc2_app_kit::NSWindowCollectionBehavior as Space;
    panel.setOpaque(false);
    panel.setHasShadow(false);
    panel.setAlphaValue(0.0001);
    panel.setCollectionBehavior(Space::CanJoinAllSpaces | Space::FullScreenAuxiliary | Space::IgnoresCycle);
    panel.setIgnoresMouseEvents(true);
    panel.setHidesOnDeactivate(false);
    panel.setLevel(3);
    panel.orderFrontRegardless();
    Ok(())
}

#[tauri::command]
pub fn ab_mark(window: tauri::WebviewWindow, sample: Value) -> Ipc<bool> {
    only_main_window(&window)?;
    if !provider_stats::no_provider_mode() { return Err("offline only".into()); }
    let stage = sample["stage"].as_str().unwrap_or_default();
    if stage == "shell" || stage == "ready" {
        let win = window.clone();
        window.run_on_main_thread(move || {
            let _ = present(&win);
            if let Ok(raw) = win.ns_window() {
                let panel = unsafe { &*(raw as *const objc2_app_kit::NSWindow) };
                println!("LVAB {}", json!({"stage":"window", "visible":panel.isVisible(),
                    "occlusion":panel.occlusionState().0,"key":panel.isKeyWindow()}));
            }
        }).map_err(|e| e.to_string())?;
        // Diagnostic process IDs only, optional on different WebKit builds.
        window.with_webview(|view| unsafe {
            use objc2::{msg_send, sel, runtime::{AnyObject, Bool}};
            let wk = &*(view.inner() as *const AnyObject);
            let _: () = msg_send![wk, setHidden: Bool::NO];
            macro_rules! pid {
                ($selector:ident) => {{
                    let can: Bool = msg_send![wk, respondsToSelector: sel!($selector)];
                    if can.as_bool() { let p: i32 = msg_send![wk, $selector]; p } else { 0 }
                }}
            }
            println!("LVAB {}", json!({"stage":"pids","web":pid!(_webProcessIdentifier),
                "gpu":pid!(_gpuProcessIdentifier),"net":pid!(_networkProcessIdentifier)}));
        }).map_err(|e| e.to_string())?;
    }
    println!("LVAB {}", sample);
    if matches!(stage, "done" | "fail") {
        println!("LVAB {}", json!({"stage":"starts","counts":provider_stats::start_counts()}));
        window.close().map_err(|e| e.to_string())?;
    }
    Ok(std::env::var("LV_AB_INIT").as_deref() == Ok("1"))
}

// Four independent bounded, synthetic IPC channels. No provider entry point.
#[tauri::command]
pub fn ab_stream(window: tauri::WebviewWindow, events: Channel<Value>, lane: usize, paced: bool) -> Ipc<()> {
    only_main_window(&window)?;
    if lane >= 4 || !provider_stats::no_provider_mode() { return Err("invalid test".into()); }
    std::thread::spawn(move || {
        let count = if paced { 100 } else { 240 };
        let line = format!("**AB{lane}** 这是合成测试。代码 " ) + "\u{60}let n = 42\u{60}。\n\n- Streaming text\n- 流式输出内容示例\n\n";
        let start = std::time::Instant::now();
        for i in 0..count + 3 {
            let (kind, text) = if i == 0 { ("registered", "") }
                else if i <= count { ("delta", line.as_str()) }
                else if i == count + 1 { ("terminal", "") }
                else { ("committed", "text") };
            if i > 0 && i <= count {
                let goal = std::time::Duration::from_micros((i-1) as u64 * if paced {20_000} else {1_000});
                std::thread::sleep(goal.saturating_sub(start.elapsed()));
            }
            if events.send(json!({"lane":lane,"sequence":i+1,"kind":kind,"payload":text,
                "senderUs":start.elapsed().as_micros()})).is_err() { break; }
        }
    });
    Ok(())
}

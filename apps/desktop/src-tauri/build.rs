fn main() {
    println!("cargo:rustc-check-cfg=cfg(b1_ui_fixture)");
    println!("cargo:rustc-check-cfg=cfg(h1_handshake_probe)");
    println!("cargo:rustc-check-cfg=cfg(b4_tier1a_probe)");
    // Release builds embed the exact source commit in the About/Update card.
    // Cargo must recompile when that value changes, even without touching Rust.
    println!("cargo:rerun-if-env-changed=LIBRAVION_BUILD_SHA");
    println!("cargo:rerun-if-env-changed=LIBRAVION_BUILD_NUMBER");
    println!("cargo:rerun-if-env-changed=LIBRAVION_UPDATER_PUBKEY");
    println!("cargo:rerun-if-env-changed=LIBRAVION_PERSONAL_PUBKEY");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let build = std::env::var("LIBRAVION_BUILD_NUMBER").unwrap_or_default();
        if let Ok(key) = std::env::var("LIBRAVION_PERSONAL_PUBKEY") {
            assert!(std::env::var_os("LIBRAVION_UPDATER_PUBKEY").is_none() && !key.trim().is_empty());
            assert!(build.parse::<u64>().is_ok_and(|n| n > 0 && n <= 9_999_999_999 && n.to_string() == build));
        }
        println!("cargo:rustc-env=LIBRAVION_PERSONAL_VERSION={}-personal.{build}", env!("CARGO_PKG_VERSION"));
    }
    tauri_build::build()
}

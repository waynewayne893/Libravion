fn main() {
    println!("cargo:rustc-check-cfg=cfg(b1_ui_fixture)");
    println!("cargo:rustc-check-cfg=cfg(h1_handshake_probe)");
    // Release builds embed the exact source commit in the About/Update card.
    // Cargo must recompile when that value changes, even without touching Rust.
    println!("cargo:rerun-if-env-changed=LIBRAVION_BUILD_SHA");
    println!("cargo:rerun-if-env-changed=LIBRAVION_UPDATER_PUBKEY");
    tauri_build::build()
}

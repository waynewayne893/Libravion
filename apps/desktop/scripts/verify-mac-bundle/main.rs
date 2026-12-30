// Run the exact install parser on the digest-bound input before requesting
// deployment approval. The richer Python provenance checks are also required.
#[allow(dead_code)]
#[path = "../../src-tauri/src/mac_update_bundle.rs"]
mod mac_update_bundle;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args_os().nth(1).ok_or("missing archive")?;
    let bytes = std::fs::read(path)?;
    mac_update_bundle::verify_for_kind(
        &bytes,
        &std::env::var("VERSION")?,
        Some(std::env::var("MAC_BUILD")?.parse()?),
        &std::env::var("SOURCE")?,
        std::env::var("LIBRAVION_UPDATER_PUBKEY")?.trim(),
        "install",
    )?;
    println!("Runtime install parser accepted the candidate");
    Ok(())
}

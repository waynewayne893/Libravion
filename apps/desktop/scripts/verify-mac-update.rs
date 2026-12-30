//! Standalone verification against the same locked minisign implementation used by Tauri.
use minisign_verify::{PublicKey, Signature};
use std::{env, fs};

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.len() != 4 && args.len() != 5 {
        eprintln!("Usage: verify-mac-update <archive> <pubkey_file> <sig_file> <version> [expected_filename]");
        std::process::exit(2);
    }
    let mut bytes = fs::read(&args[0]).expect("failed to read archive");
    let key = PublicKey::decode(&fs::read_to_string(&args[1]).expect("failed to read public key"))
        .expect("invalid public key");
    let sig = Signature::decode(&fs::read_to_string(&args[2]).expect("failed to read signature"))
        .expect("invalid signature");
    let version = &args[3];
    let expected_filename = args
        .get(4)
        .map(String::as_str)
        .unwrap_or("Libravion.app.tar.gz");

    key.verify(&bytes, &sig, true).expect("untrusted artifact");

    let comment = sig.trusted_comment();
    let versions: Vec<_> = comment
        .split('\t')
        .filter_map(|f| f.strip_prefix("version:"))
        .collect();
    assert_eq!(
        versions,
        [version.as_str()],
        "signed version mismatch in trusted comment"
    );

    let files: Vec<_> = comment
        .split('\t')
        .filter_map(|f| f.strip_prefix("file:"))
        .collect();
    assert_eq!(
        files,
        [expected_filename],
        "signed filename mismatch in trusted comment"
    );

    assert!(!bytes.is_empty(), "empty archive");
    bytes[0] ^= 1;
    assert!(
        key.verify(&bytes, &sig, true).is_err(),
        "leading-byte tamper was not rejected"
    );
    bytes[0] ^= 1;
    let mid = bytes.len() / 2;
    bytes[mid] ^= 1;
    assert!(
        key.verify(&bytes, &sig, true).is_err(),
        "middle-byte tamper was not rejected"
    );

    println!("Package, signed filename, and signed version verified. Modified bytes rejected.");
}

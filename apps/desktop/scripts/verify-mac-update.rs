//! Standalone verification against the same locked minisign implementation used by Tauri.
use minisign_verify::{PublicKey, Signature};
use std::{env, fs};
fn main() {
    let mut args = env::args().skip(1);
    let mut bytes = fs::read(args.next().unwrap()).unwrap();
    let key = PublicKey::decode(&fs::read_to_string(args.next().unwrap()).unwrap()).unwrap();
    let sig = Signature::decode(&fs::read_to_string(args.next().unwrap()).unwrap()).unwrap();
    let version = args.next().unwrap();
    key.verify(&bytes, &sig, true).expect("untrusted artifact");
    let versions: Vec<_> = sig.trusted_comment().split('\t')
        .filter_map(|f| f.strip_prefix("version:")).collect();
    assert_eq!(versions, [version.as_str()]);
    bytes[0] ^= 1;
    assert!(key.verify(&bytes, &sig, true).is_err());
    println!("Package and signed version verified. Modified bytes rejected.");
}

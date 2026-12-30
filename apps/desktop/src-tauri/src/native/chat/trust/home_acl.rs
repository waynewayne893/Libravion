//! macOS can protect a user's home with a single deny-delete entry.
//! This never accepts an access grant, a package ACL or an unknown ACL.
use std::{ffi::c_void, path::Path, ptr};

// Darwin sys/acl.h. Entry descriptors are borrowed from the ACL.
const ACL_FIRST_ENTRY: i32 = 0;
const ACL_LAST_ENTRY: i32 = -2;
const ACL_EXTENDED_DENY: i32 = 2;
const ACL_DELETE: u64 = 1 << 4;

extern "C" {
    fn acl_get_entry(acl: *mut c_void, id: i32, out: *mut *mut c_void) -> i32;
    fn acl_get_tag_type(entry: *mut c_void, tag: *mut i32) -> i32;
    fn acl_get_permset_mask_np(entry: *mut c_void, mask: *mut u64) -> i32;
}

/// # Safety
/// `acl` is a non-null, live ACL returned by Darwin and exclusively borrowed here.
pub(super) unsafe fn home_delete_protection(
    acl: *mut c_void,
    path: &Path,
    standalone_home: Option<&Path>,
    owned_directory: bool,
) -> bool {
    if !owned_directory || standalone_home.map(Path::as_os_str) != Some(path.as_os_str()) {
        return false;
    }
    let (mut first, mut last) = (ptr::null_mut(), ptr::null_mut());
    let (mut tag, mut mask) = (0, 0);
    // Require two successful lookups. Never treat a failed NEXT as proof
    // that there is no second entry, even if the first one is a denial.
    unsafe {
        acl_get_entry(acl, ACL_FIRST_ENTRY, &mut first) == 0
            && !first.is_null()
            && acl_get_entry(acl, ACL_LAST_ENTRY, &mut last) == 0
            && first == last
            && acl_get_tag_type(first, &mut tag) == 0
            && tag == ACL_EXTENDED_DENY
            && acl_get_permset_mask_np(first, &mut mask) == 0
            && mask == ACL_DELETE
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    extern "C" {
        fn acl_init(count: i32) -> *mut c_void;
        fn acl_create_entry(acl: *mut *mut c_void, entry: *mut *mut c_void) -> i32;
        fn acl_set_tag_type(entry: *mut c_void, tag: i32) -> i32;
        fn acl_set_permset_mask_np(entry: *mut c_void, mask: u64) -> i32;
    }

    const ACL_EXTENDED_ALLOW: i32 = 1;
    const ACL_WRITE_DATA: u64 = 1 << 1;
    const PROTECT: (i32, u64) = (ACL_EXTENDED_DENY, ACL_DELETE);
    const GRANT: (i32, u64) = (ACL_EXTENDED_ALLOW, ACL_WRITE_DATA);

    // No changes to a file's permissions, no access to a real home directory.
    fn evaluate(entries: &[(i32, u64)], path: &Path, home: Option<&Path>, owned: bool) -> bool {
        unsafe {
            let mut acl = acl_init(3);
            assert!(!acl.is_null());
            for &(tag, mask) in entries {
                let mut entry = ptr::null_mut();
                assert_eq!(acl_create_entry(&mut acl, &mut entry), 0);
                assert_eq!(acl_set_tag_type(entry, tag), 0);
                assert_eq!(acl_set_permset_mask_np(entry, mask), 0);
            }
            let accepted = home_delete_protection(acl, path, home, owned);
            super::super::acl_free(acl);
            accepted
        }
    }

    #[test]
    fn only_the_exact_standalone_home_can_have_delete_protection() {
        let home = Path::new("/Users/synthetic");
        assert!(evaluate(&[PROTECT], home, Some(home), true));
        assert!(!evaluate(&[PROTECT], home, None, true));
        assert!(!evaluate(&[PROTECT], home, Some(home), false));
        for path in [
            "/Users",
            "/Users/synthetic/.codex",
            "/Users/synthetic/.",
            super::super::INSTALL,
        ] {
            assert!(!evaluate(&[PROTECT], Path::new(path), Some(home), true));
        }
    }

    #[test]
    fn reject_any_grant_extra_entry_or_unrecognized_mask() {
        let home = Path::new("/Users/synthetic");
        for entries in [
            vec![],
            vec![GRANT],
            vec![(ACL_EXTENDED_ALLOW, ACL_DELETE)],
            vec![(ACL_EXTENDED_DENY, ACL_DELETE | ACL_WRITE_DATA)],
            vec![PROTECT, GRANT],
            vec![GRANT, PROTECT],
            vec![PROTECT, PROTECT],
            vec![PROTECT, GRANT, PROTECT],
        ] {
            assert!(!evaluate(&entries, home, Some(home), true), "{entries:?}");
        }
    }
}

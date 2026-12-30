//! Read entries from an already pinned directory. Never reopen a pathname.
use std::{ffi::CStr, fs::File, io, os::fd::IntoRawFd};

struct Entries(*mut libc::DIR);

impl Drop for Entries {
    fn drop(&mut self) {
        unsafe {
            libc::closedir(self.0);
        }
    }
}

/// Return false on truncation. Returning false from a callback stops the walk.
pub(crate) fn scan(
    folder: File,
    limit: usize,
    mut accept: impl FnMut(&CStr, u8) -> bool,
) -> io::Result<bool> {
    let fd = folder.into_raw_fd();
    // On success fdopendir takes ownership of the descriptor. Keep its
    // stream local to this worker and copy each name before advancing it.
    let ptr = unsafe { libc::fdopendir(fd) };
    if ptr.is_null() {
        let error = io::Error::last_os_error();
        unsafe {
            libc::close(fd);
        }
        return Err(error);
    }
    let entries = Entries(ptr);
    for _ in 0..limit {
        unsafe {
            *libc::__error() = 0;
        }
        let entry = unsafe { libc::readdir(entries.0) };
        if entry.is_null() {
            let error = io::Error::last_os_error();
            if error.raw_os_error() != Some(0) {
                return Err(error);
            }
            return Ok(true);
        }
        let entry = unsafe { &*entry };
        // Darwin guarantees a NUL-terminated d_name for a successful readdir.
        let name = unsafe { CStr::from_ptr(entry.d_name.as_ptr()) };
        if name != c"." && name != c".." && !accept(name, entry.d_type) {
            return Ok(false);
        }
    }
    Ok(false)
}

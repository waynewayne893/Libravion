//! Shared Darwin/XNU `ObserveOnly` process-session lifecycle primitives.
//!
//! Promoted from the test-verified containment prototype so the public Tier 1A
//! runtime, the debug-only `b4_tier1a_probe`, and `#[cfg(test)] containment.rs`
//! share **one** implementation with zero duplicated FFI or lifecycle logic.
//!
//! Explicit boundaries:
//! - Does **NOT** apply `RLIMIT_NPROC = (0, 0)` (that remains strictly inside
//!   `#[cfg(test)] containment.rs` as the falsified monolithic ZeroFork control).
//! - Does **NOT** produce any tree-exit completeness proof or flip any Official
//!   admission gate.
//! - Uses D2-allowed `PROC_PIDTBSDINFO` metadata only (zero env, argv, memory,
//!   fd, or credential reads).
//! - Always emits honest non-containment Stop verdicts
//!   (`PgrpConfirmedResidualsUnknown`, `KnownResidualDetected`, or
//!   `ExitUncertain`) — never `CHAT_ONLY_QUIESCED` or `KNOWN_SET_EXITED`.

use crate::Result;
use std::{
    ffi::{c_void, CString},
    fs::File,
    io::{self, Read},
    os::unix::{ffi::OsStrExt, io::FromRawFd},
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

pub(crate) const F_GETFD: i32 = 1;
pub(crate) const F_SETFD: i32 = 2;
pub(crate) const FD_CLOEXEC: i32 = 1;
pub(crate) const P_PID: u32 = 1;
pub(crate) const WEXITED: i32 = 0x0000_0004;
pub(crate) const STDIN_FILENO: i32 = 0;
pub(crate) const STDOUT_FILENO: i32 = 1;
pub(crate) const STDERR_FILENO: i32 = 2;
pub(crate) const WNOHANG: i32 = 0x0000_0001;
pub(crate) const WNOWAIT: i32 = 0x0000_0020;
pub(crate) const EVFILT_PROC: i16 = -5;
pub(crate) const EV_ADD: u16 = 0x0001;
pub(crate) const EV_ENABLE: u16 = 0x0004;
pub(crate) const NOTE_EXIT: u32 = 0x8000_0000;
pub(crate) const NOTE_FORK: u32 = 0x4000_0000;
pub(crate) const NOTE_EXEC: u32 = 0x2000_0000;
pub(crate) const NOTE_EXITSTATUS: u32 = 0x0400_0000;
pub(crate) const PROC_PIDTBSDINFO: i32 = 3;
pub(crate) const SIGKILL: i32 = 9;
pub(crate) const ESRCH: i32 = 3;
pub(crate) const EINTR: i32 = 4;
pub(crate) const CLD_EXITED: i32 = 1;
pub(crate) const MAX_CAPTURED_LINES: usize = 64;
pub(crate) const MAX_LINE_BYTES: usize = 1024;
pub(crate) const MAX_PID_SLOTS: usize = 1024;

#[repr(C)]
#[derive(Clone, Copy)]
pub(crate) struct KEvent {
    pub ident: usize,
    pub filter: i16,
    pub flags: u16,
    pub fflags: u32,
    pub data: isize,
    pub udata: *mut c_void,
}

impl Default for KEvent {
    fn default() -> Self {
        Self {
            ident: 0,
            filter: 0,
            flags: 0,
            fflags: 0,
            data: 0,
            udata: std::ptr::null_mut(),
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub(crate) struct TimeSpec {
    pub tv_sec: isize,
    pub tv_nsec: isize,
}

/// Exact Darwin arm64 `struct proc_bsdinfo` layout (136 bytes).
#[repr(C)]
#[derive(Clone, Copy)]
pub(crate) struct ProcBsdInfo {
    pub pbi_flags: u32,
    pub pbi_status: u32,
    pub pbi_xstatus: u32,
    pub pbi_pid: u32,
    pub pbi_ppid: u32,
    pub pbi_uid: u32,
    pub pbi_gid: u32,
    pub pbi_ruid: u32,
    pub pbi_rgid: u32,
    pub pbi_svuid: u32,
    pub pbi_svgid: u32,
    pub rfu_1: u32,
    pub pbi_comm: [u8; 16],
    pub pbi_name: [u8; 32],
    pub pbi_nfiles: u32,
    pub pbi_pgid: u32,
    pub pbi_pjobc: u32,
    pub e_tdev: u32,
    pub e_tpgid: u32,
    pub pbi_nice: i32,
    pub pbi_start_tvsec: u64,
    pub pbi_start_tvusec: u64,
}

impl Default for ProcBsdInfo {
    fn default() -> Self {
        Self {
            pbi_flags: 0,
            pbi_status: 0,
            pbi_xstatus: 0,
            pbi_pid: 0,
            pbi_ppid: 0,
            pbi_uid: 0,
            pbi_gid: 0,
            pbi_ruid: 0,
            pbi_rgid: 0,
            pbi_svuid: 0,
            pbi_svgid: 0,
            rfu_1: 0,
            pbi_comm: [0; 16],
            pbi_name: [0; 32],
            pbi_nfiles: 0,
            pbi_pgid: 0,
            pbi_pjobc: 0,
            e_tdev: 0,
            e_tpgid: 0,
            pbi_nice: 0,
            pbi_start_tvsec: 0,
            pbi_start_tvusec: 0,
        }
    }
}

/// Exact Darwin arm64 `siginfo_t` layout (104 bytes).
#[repr(C)]
#[derive(Clone, Copy)]
pub(crate) struct SigInfo {
    pub si_signo: i32,
    pub si_errno: i32,
    pub si_code: i32,
    pub si_pid: i32,
    pub si_uid: u32,
    pub si_status: i32,
    pub _rest: [u8; 80],
}

impl Default for SigInfo {
    fn default() -> Self {
        Self {
            si_signo: 0,
            si_errno: 0,
            si_code: 0,
            si_pid: 0,
            si_uid: 0,
            si_status: 0,
            _rest: [0; 80],
        }
    }
}

extern "C" {
    pub(crate) fn fork() -> i32;
    pub(crate) fn dup2(oldfd: i32, newfd: i32) -> i32;
    pub(crate) fn chdir(path: *const i8) -> i32;
    pub(crate) fn execve(
        path: *const i8,
        argv: *const *const i8,
        envp: *const *const i8,
    ) -> i32;
    pub(crate) fn _exit(status: i32) -> !;
    pub(crate) fn waitpid(pid: i32, status: *mut i32, options: i32) -> i32;
    pub(crate) fn setsid() -> i32;
    pub(crate) fn getsid(pid: i32) -> i32;
    pub(crate) fn getpgid(pid: i32) -> i32;
    pub(crate) fn getpid() -> i32;
    pub(crate) fn geteuid() -> u32;
    pub(crate) fn kill(pid: i32, sig: i32) -> i32;
    pub(crate) fn pipe(fds: *mut i32) -> i32;
    pub(crate) fn fcntl(fd: i32, cmd: i32, ...) -> i32;
    pub(crate) fn read(fd: i32, buf: *mut c_void, count: usize) -> isize;
    pub(crate) fn write(fd: i32, buf: *const c_void, count: usize) -> isize;
    pub(crate) fn close(fd: i32) -> i32;
    pub(crate) fn kqueue() -> i32;
    pub(crate) fn kevent(
        kq: i32,
        changelist: *const KEvent,
        nchanges: i32,
        eventlist: *mut KEvent,
        nevents: i32,
        timeout: *const TimeSpec,
    ) -> i32;
    pub(crate) fn waitid(idtype: u32, id: u32, infop: *mut SigInfo, options: i32) -> i32;
    pub(crate) fn proc_pidinfo(
        pid: i32,
        flavor: i32,
        arg: u64,
        buffer: *mut c_void,
        buffersize: i32,
    ) -> i32;
    pub(crate) fn proc_listpgrppids(pgrpid: i32, buffer: *mut c_void, buffersize: i32) -> i32;
    pub(crate) fn proc_listchildpids(ppid: i32, buffer: *mut c_void, buffersize: i32) -> i32;
    fn sysctlbyname(
        name: *const i8,
        old: *mut c_void,
        len: *mut usize,
        new: *mut c_void,
        size: usize,
    ) -> i32;
}

/// D2-allowed process identity metadata captured from `PROC_PIDTBSDINFO`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct PinnedIdentity {
    pub pid: i32,
    pub ppid: i32,
    pub pgid: i32,
    pub uid: u32,
    pub start: (u64, u64),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ResidualSource {
    Pgrp,
    DirectChild,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct ResidualMember {
    pub identity: PinnedIdentity,
    pub source: ResidualSource,
}

/// Honest non-containment Stop verdict for Darwin `ObserveOnly` sessions.
///
/// Deliberately cannot represent `CHAT_ONLY_QUIESCED`, `KNOWN_SET_EXITED`, or
/// any process-tree completeness claim.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum HonestStopVerdict {
    /// Root exited cleanly and process group probed empty; detached `setsid()`
    /// escapees remain structurally unobservable on host macOS.
    PgrpConfirmedResidualsUnknown,
    /// At least one residual member remained in the process group or direct
    /// children snapshot while the root was zombie-pinned or after reap.
    KnownResidualDetected,
    /// Root exit was not confirmed, `kqueue` failed, or identity check failed.
    ExitUncertain,
}

impl HonestStopVerdict {
    pub(crate) fn as_lease_state(self) -> &'static str {
        match self {
            Self::PgrpConfirmedResidualsUnknown => "TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN",
            Self::KnownResidualDetected => "TIER1A_KNOWN_RESIDUAL_DETECTED",
            Self::ExitUncertain => "QUARANTINED",
        }
    }

    pub(crate) fn as_verdict_code(self) -> &'static str {
        match self {
            Self::PgrpConfirmedResidualsUnknown => "PGRP_CONFIRMED_RESIDUALS_UNKNOWN",
            Self::KnownResidualDetected => "KNOWN_RESIDUAL_DETECTED",
            Self::ExitUncertain => "EXIT_UNCERTAIN",
        }
    }
}

/// Sticky `EVFILT_PROC` telemetry flags accumulated across a session lifetime.
#[derive(Clone, Debug, Default)]
pub(crate) struct ProcTelemetry {
    pub fork_observed: bool,
    pub initial_exec_observed: bool,
    pub initial_exec_acknowledged: bool,
    pub post_launch_exec_observed: bool,
    pub exit_event_seen: bool,
    pub kqueue_error: Option<String>,
}

/// Complete observation returned by explicit `ObserveOnlySession::close_and_observe`.
#[derive(Clone, Debug)]
pub(crate) struct ObserveOnlyReport {
    pub pinned: PinnedIdentity,
    pub identity_reverified_before_kill: Option<bool>,
    pub forced: bool,
    pub root: String,
    pub exit_confirmed: bool,
    pub pipes_drained: bool,
    pub fork_observed: bool,
    pub initial_exec_observed: bool,
    pub post_launch_exec_observed: bool,
    pub kqueue_error: Option<String>,
    pub zombie_pgrp_members: Vec<ResidualMember>,
    pub zombie_child_members: Vec<ResidualMember>,
    pub pgrp_empty_after_reap: Option<bool>,
    pub verdict: HonestStopVerdict,
    pub stdout_lines: Vec<String>,
    pub stderr_lines: Vec<String>,
}

pub(crate) fn valid_boot_uuid(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| {
            if [8, 13, 18, 23].contains(&i) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
        && id.bytes().any(|b| b != b'-' && b != b'0')
}

pub(crate) fn boot_session_uuid() -> Result<String> {
    let mut buf = [0u8; 37];
    let mut len = buf.len();
    // SAFETY: fixed NUL-terminated sysctl name, bounded output buffer, read-only.
    if unsafe {
        sysctlbyname(
            c"kern.bootsessionuuid".as_ptr(),
            buf.as_mut_ptr().cast(),
            &mut len,
            std::ptr::null_mut(),
            0,
        )
    } != 0
        || len != 37
        || buf[36] != 0
    {
        return Err("无法读取系统启动代次".into());
    }
    let value = std::str::from_utf8(&buf[..36])?;
    if !valid_boot_uuid(value) {
        return Err("启动代次无效".into());
    }
    Ok(value.to_ascii_lowercase())
}

pub(crate) fn set_cloexec(fd: i32) -> io::Result<()> {
    // SAFETY: valid owned file descriptor.
    let flags = unsafe { fcntl(fd, F_GETFD) };
    if flags < 0 {
        return Err(io::Error::last_os_error());
    }
    if unsafe { fcntl(fd, F_SETFD, flags | FD_CLOEXEC) } < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

pub(crate) fn make_cloexec_pipe() -> io::Result<[i32; 2]> {
    let mut fds = [-1i32; 2];
    // SAFETY: fds points to two writable i32 slots.
    if unsafe { pipe(fds.as_mut_ptr()) } != 0 {
        return Err(io::Error::last_os_error());
    }
    if let Err(e) = set_cloexec(fds[0]).and_then(|()| set_cloexec(fds[1])) {
        unsafe {
            close(fds[0]);
            close(fds[1]);
        }
        return Err(e);
    }
    Ok(fds)
}

pub(crate) fn write_byte_all(fd: i32, byte: u8) -> io::Result<()> {
    loop {
        // SAFETY: valid fd and 1-byte buffer.
        let n = unsafe { write(fd, (&byte as *const u8).cast(), 1) };
        if n == 1 {
            return Ok(());
        }
        if n < 0 {
            let err = io::Error::last_os_error();
            if err.raw_os_error() == Some(EINTR) {
                continue;
            }
            return Err(err);
        }
        return Err(io::Error::new(io::ErrorKind::WriteZero, "short barrier write"));
    }
}

pub(crate) fn read_byte_exact(fd: i32) -> io::Result<u8> {
    let mut byte = 0u8;
    loop {
        // SAFETY: valid fd and 1-byte writable buffer.
        let n = unsafe { read(fd, (&mut byte as *mut u8).cast(), 1) };
        if n == 1 {
            return Ok(byte);
        }
        if n == 0 {
            return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "barrier closed"));
        }
        let err = io::Error::last_os_error();
        if err.raw_os_error() == Some(EINTR) {
            continue;
        }
        return Err(err);
    }
}

pub(crate) fn read_bsd_info(pid: i32) -> Result<PinnedIdentity> {
    bsd_identity(pid, false)
}

fn bsd_identity(pid: i32, include_zombie: bool) -> Result<PinnedIdentity> {
    if pid <= 0 {
        return Err("无效进程号".into());
    }
    let mut info = ProcBsdInfo::default();
    let expected = std::mem::size_of::<ProcBsdInfo>() as i32;
    // SAFETY: info is properly aligned, zero-initialized, and sized to struct proc_bsdinfo.
    let rc = unsafe {
        proc_pidinfo(
            pid,
            PROC_PIDTBSDINFO,
            u64::from(include_zombie),
            (&mut info as *mut ProcBsdInfo).cast(),
            expected,
        )
    };
    if rc != expected {
        return Err(format!("PROC_PIDTBSDINFO 不可用 pid={pid} rc={rc}").into());
    }
    Ok(PinnedIdentity {
        pid: info.pbi_pid as i32,
        ppid: info.pbi_ppid as i32,
        pgid: info.pbi_pgid as i32,
        uid: info.pbi_uid,
        start: (info.pbi_start_tvsec, info.pbi_start_tvusec),
    })
}

pub(crate) fn verify_identity_match(
    pinned: &PinnedIdentity,
    current: &PinnedIdentity,
) -> Result<bool> {
    if pinned.start == (0, 0) || current.start == (0, 0) {
        return Ok(false);
    }
    Ok(pinned.pid == current.pid
        && pinned.ppid == current.ppid
        && pinned.pgid == current.pgid
        && pinned.uid == current.uid
        && pinned.start == current.start)
}

pub(crate) fn list_pids_pgrp(pgid: i32) -> Result<Vec<i32>> {
    // Darwin/XNU proc_listpgrppids() returns the COUNT of PIDs (not bytes).
    let mut buf = vec![0i32; MAX_PID_SLOTS];
    let cap = (buf.len() * std::mem::size_of::<i32>()) as i32;
    // SAFETY: buf provides cap writable bytes.
    let count = unsafe { proc_listpgrppids(pgid, buf.as_mut_ptr().cast(), cap) };
    if count < 0 {
        return Err(format!("proc_listpgrppids 失败 pgid={pgid} rc={count}").into());
    }
    let len = (count as usize).min(buf.len());
    buf.truncate(len);
    buf.retain(|&p| p > 0);
    Ok(buf)
}

pub(crate) fn list_pids_children(ppid: i32) -> Result<Vec<i32>> {
    // Darwin/XNU proc_listchildpids() returns the COUNT of PIDs (not bytes).
    let mut buf = vec![0i32; MAX_PID_SLOTS];
    let cap = (buf.len() * std::mem::size_of::<i32>()) as i32;
    // SAFETY: buf provides cap writable bytes.
    let count = unsafe { proc_listchildpids(ppid, buf.as_mut_ptr().cast(), cap) };
    if count < 0 {
        return Err(format!("proc_listchildpids 失败 ppid={ppid} rc={count}").into());
    }
    let len = (count as usize).min(buf.len());
    buf.truncate(len);
    buf.retain(|&p| p > 0);
    Ok(buf)
}

pub(crate) fn collect_residuals(
    root_pid: i32,
    pids: Vec<i32>,
    source: ResidualSource,
) -> Vec<ResidualMember> {
    let mut out = Vec::new();
    for pid in pids {
        if pid == root_pid || pid <= 0 {
            continue;
        }
        let identity = read_bsd_info(pid).unwrap_or(PinnedIdentity {
            pid,
            ppid: -1,
            pgid: -1,
            uid: u32::MAX,
            start: (0, 0),
        });
        out.push(ResidualMember { identity, source });
    }
    out
}

pub(crate) fn format_wait_status_code(status: i32) -> String {
    if (status & 0x7f) == 0 {
        let code = (status >> 8) & 0xff;
        format!("WAIT:{code}")
    } else {
        let sig = status & 0x7f;
        format!("WAIT:signal:{sig}")
    }
}

pub(crate) fn wait_for_pid(pid: i32, options: i32) -> io::Result<Option<i32>> {
    let mut status = 0i32;
    loop {
        // SAFETY: status points to a writable i32.
        let rc = unsafe { waitpid(pid, &mut status, options) };
        if rc == pid {
            return Ok(Some(status));
        }
        if rc == 0 {
            return Ok(None);
        }
        let err = io::Error::last_os_error();
        if err.raw_os_error() == Some(EINTR) {
            continue;
        }
        return Err(err);
    }
}

pub(crate) fn register_proc_kqueue(pid: i32) -> Result<i32> {
    let kq = unsafe { kqueue() };
    if kq < 0 {
        return Err(io::Error::last_os_error().into());
    }
    let change = KEvent {
        ident: pid as usize,
        filter: EVFILT_PROC,
        flags: EV_ADD | EV_ENABLE,
        fflags: NOTE_FORK | NOTE_EXEC | NOTE_EXIT | NOTE_EXITSTATUS,
        data: 0,
        udata: std::ptr::null_mut(),
    };
    let reg = unsafe { kevent(kq, &change, 1, std::ptr::null_mut(), 0, std::ptr::null()) };
    if reg < 0 {
        let err = io::Error::last_os_error();
        unsafe {
            close(kq);
        }
        return Err(err.into());
    }
    Ok(kq)
}

pub(crate) fn drain_proc_kqueue(kq: i32, pid: i32, telemetry: &mut ProcTelemetry) {
    if kq < 0 {
        return;
    }
    let mut events = [KEvent::default(); 16];
    let zero = TimeSpec {
        tv_sec: 0,
        tv_nsec: 0,
    };
    loop {
        let n = unsafe {
            kevent(
                kq,
                std::ptr::null(),
                0,
                events.as_mut_ptr(),
                events.len() as i32,
                &zero,
            )
        };
        if n == 0 {
            break;
        }
        if n < 0 {
            let err = io::Error::last_os_error();
            if err.raw_os_error() == Some(EINTR) {
                continue;
            }
            telemetry.kqueue_error = Some(format!("kevent error: {err}"));
            break;
        }
        for ev in &events[..n as usize] {
            if ev.filter != EVFILT_PROC || ev.ident != pid as usize {
                continue;
            }
            if (ev.fflags & NOTE_FORK) != 0 {
                telemetry.fork_observed = true;
            }
            if (ev.fflags & NOTE_EXEC) != 0 {
                if telemetry.initial_exec_acknowledged {
                    telemetry.post_launch_exec_observed = true;
                } else {
                    telemetry.initial_exec_observed = true;
                }
            }
            if (ev.fflags & NOTE_EXIT) != 0 {
                telemetry.exit_event_seen = true;
            }
        }
        if (n as usize) < events.len() {
            break;
        }
    }
}

pub(crate) fn probe_pgrp_empty(pgid: i32) -> Option<bool> {
    if pgid <= 1 {
        return None;
    }
    let rc = unsafe { kill(-pgid, 0) };
    if rc == 0 {
        Some(false)
    } else {
        let err = io::Error::last_os_error();
        if err.raw_os_error() == Some(ESRCH) {
            Some(true)
        } else {
            None
        }
    }
}

pub(crate) fn reverify_and_kill_root(pinned: &PinnedIdentity) -> Result<(bool, bool)> {
    let current = match read_bsd_info(pinned.pid) {
        Ok(id) => id,
        Err(_) => return Ok((false, false)),
    };
    let ok = verify_identity_match(pinned, &current).unwrap_or(false);
    if !ok {
        return Ok((false, false));
    }
    let rc = unsafe { kill(pinned.pid, SIGKILL) };
    if rc == 0 {
        Ok((true, true))
    } else {
        let err = io::Error::last_os_error();
        if err.raw_os_error() == Some(ESRCH) {
            Ok((true, false))
        } else {
            Err(err.into())
        }
    }
}

pub(crate) fn reverify_and_kill_pgrp(pinned: &PinnedIdentity) -> Result<(bool, bool)> {
    signal_owned_group(pinned, false)
}

fn signal_owned_group(pinned: &PinnedIdentity, include_zombie: bool) -> Result<(bool, bool)> {
    let current = match bsd_identity(pinned.pid, include_zombie) {
        Ok(id) => id,
        Err(_) => return Ok((false, false)),
    };
    let ok = verify_identity_match(pinned, &current).unwrap_or(false);
    if !ok {
        return Ok((false, false));
    }
    if pinned.pgid <= 1 {
        return Ok((true, false));
    }
    let rc = unsafe { kill(-pinned.pgid, SIGKILL) };
    if rc == 0 {
        Ok((true, true))
    } else {
        let err = io::Error::last_os_error();
        if err.raw_os_error() == Some(ESRCH) {
            Ok((true, false))
        } else {
            Err(err.into())
        }
    }
}

pub(crate) fn zombie_pin_and_scan(
    pinned: &PinnedIdentity,
    telemetry: &mut ProcTelemetry,
) -> (Vec<ResidualMember>, Vec<ResidualMember>) {
    let pgrp = match list_pids_pgrp(pinned.pgid) {
        Ok(pids) => collect_residuals(pinned.pid, pids, ResidualSource::Pgrp),
        Err(e) => {
            telemetry.kqueue_error = Some(match telemetry.kqueue_error.take() {
                Some(prev) => format!("{prev}; {e}"),
                None => e.to_string(),
            });
            Vec::new()
        }
    };
    let children = match list_pids_children(pinned.pid) {
        Ok(pids) => collect_residuals(pinned.pid, pids, ResidualSource::DirectChild),
        Err(e) => {
            telemetry.kqueue_error = Some(match telemetry.kqueue_error.take() {
                Some(prev) => format!("{prev}; {e}"),
                None => e.to_string(),
            });
            Vec::new()
        }
    };
    (pgrp, children)
}

pub(crate) fn spawn_line_reader<R: Read + Send + 'static>(
    mut reader: R,
    eof_flag: Arc<AtomicBool>,
    lines: Arc<Mutex<Vec<String>>>,
) -> JoinHandle<()> {
    thread::spawn(move || {
        let mut buf = [0u8; 4096];
        let mut pending = Vec::<u8>::new();
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    for &b in &buf[..n] {
                        if b == b'\n' {
                            let mut guard = lines.lock().unwrap_or_else(|e| e.into_inner());
                            if guard.len() < MAX_CAPTURED_LINES {
                                guard.push(String::from_utf8_lossy(&pending).into_owned());
                            }
                            pending.clear();
                        } else if pending.len() < MAX_LINE_BYTES {
                            pending.push(b);
                        }
                    }
                }
                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
        if !pending.is_empty() {
            let mut guard = lines.lock().unwrap_or_else(|e| e.into_inner());
            if guard.len() < MAX_CAPTURED_LINES {
                guard.push(String::from_utf8_lossy(&pending).into_owned());
            }
        }
        eof_flag.store(true, Ordering::Release);
    })
}

fn close_fds(fds: &[i32]) {
    for &fd in fds {
        if fd >= 0 {
            unsafe {
                close(fd);
            }
        }
    }
}

/// Spawn a `setsid()`-locked child behind the `rdy`/`go` pipe barrier with D2
/// `PROC_PIDTBSDINFO` pinning and pre-exec `kqueue EVFILT_PROC` registration.
///
/// Returns `(pinned, kq, stdin_write, stdout_read, stderr_read)`.
pub(crate) fn spawn_session_locked(
    exe: &Path,
    args: &[&str],
    env: &[(String, String)],
    cwd: &Path,
) -> Result<(PinnedIdentity, i32, File, File, File)> {
    spawn_session_before_exec(exe, args, env, cwd, |_| Ok(()))
}

// Parent-only admission while the child is still blocked on go. Failure
// closes go without writing G and reaps the child before returning.
fn parent_close_limit() -> libc::c_int {
    let fallback = (unsafe { libc::getdtablesize() }).clamp(256, 65_536);
    let Ok(entries) = std::fs::read_dir("/dev/fd") else {
        return fallback;
    };
    let max_seen = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| e.file_name().to_str()?.parse::<libc::c_int>().ok())
        .max()
        .unwrap_or(255);
    max_seen.saturating_add(65).clamp(256, 65_536)
}

fn spawn_session_before_exec(
    exe: &Path,
    args: &[&str],
    env: &[(String, String)],
    cwd: &Path,
    before_exec: impl FnOnce(PinnedIdentity) -> Result<()>,
) -> Result<(PinnedIdentity, i32, File, File, File)> {
    let exe_c = CString::new(exe.as_os_str().as_bytes())?;
    let cwd_c = CString::new(cwd.as_os_str().as_bytes())?;
    let mut argv_c = Vec::with_capacity(args.len() + 1);
    argv_c.push(exe_c.clone());
    for arg in args {
        argv_c.push(CString::new(*arg)?);
    }
    let mut argv_ptrs: Vec<*const i8> = argv_c.iter().map(|s| s.as_ptr()).collect();
    argv_ptrs.push(std::ptr::null());

    let mut env_c = Vec::with_capacity(env.len());
    for (k, v) in env {
        env_c.push(CString::new(format!("{k}={v}"))?);
    }
    let mut env_ptrs: Vec<*const i8> = env_c.iter().map(|s| s.as_ptr()).collect();
    env_ptrs.push(std::ptr::null());

    let rdy = make_cloexec_pipe()?;
    let go = make_cloexec_pipe().map_err(|e| {
        close_fds(&rdy);
        e
    })?;
    let in_pipe = make_cloexec_pipe().map_err(|e| {
        close_fds(&rdy);
        close_fds(&go);
        e
    })?;
    let out_pipe = make_cloexec_pipe().map_err(|e| {
        close_fds(&rdy);
        close_fds(&go);
        close_fds(&in_pipe);
        e
    })?;
    let err_pipe = make_cloexec_pipe().map_err(|e| {
        close_fds(&rdy);
        close_fds(&go);
        close_fds(&in_pipe);
        close_fds(&out_pipe);
        e
    })?;

    let parent_pid = unsafe { getpid() };
    let parent_uid = unsafe { geteuid() };
    let max_fd = parent_close_limit();

    let pid = unsafe { fork() };
    if pid < 0 {
        let err = io::Error::last_os_error();
        close_fds(&rdy);
        close_fds(&go);
        close_fds(&in_pipe);
        close_fds(&out_pipe);
        close_fds(&err_pipe);
        return Err(err.into());
    }

    if pid == 0 {
        // Async-signal-safe child path only until execve/_exit.
        unsafe {
            close(rdy[0]);
            close(go[1]);
            close(in_pipe[1]);
            close(out_pipe[0]);
            close(err_pipe[0]);

            if dup2(in_pipe[0], STDIN_FILENO) < 0
                || dup2(out_pipe[1], STDOUT_FILENO) < 0
                || dup2(err_pipe[1], STDERR_FILENO) < 0
            {
                _exit(110);
            }
            if in_pipe[0] > STDERR_FILENO {
                close(in_pipe[0]);
            }
            if out_pipe[1] > STDERR_FILENO {
                close(out_pipe[1]);
            }
            if err_pipe[1] > STDERR_FILENO {
                close(err_pipe[1]);
            }
            // Close any non-CLOEXEC fds inherited from the parent (e.g. flock handles)
            // before execve so grandchildren cannot accidentally pin ledger locks.
            for fd in 3..max_fd {
                if fd != rdy[1] && fd != go[0] {
                    let _ = close(fd);
                }
            }
            if chdir(cwd_c.as_ptr()) != 0 {
                _exit(111);
            }
            if setsid() < 0 {
                _exit(112);
            }
            let me = getpid();
            if getpgid(0) != me || getsid(0) != me {
                _exit(113);
            }
            if write_byte_all(rdy[1], b'R').is_err() {
                _exit(116);
            }
            close(rdy[1]);
            match read_byte_exact(go[0]) {
                Ok(b'G') => {}
                _ => _exit(117),
            }
            execve(exe_c.as_ptr(), argv_ptrs.as_ptr(), env_ptrs.as_ptr());
            _exit(127);
        }
    }

    close_fds(&[rdy[1], go[0], in_pipe[0], out_pipe[1], err_pipe[1]]);

    let ready = read_byte_exact(rdy[0]);
    close_fds(&[rdy[0]]);
    if !matches!(ready, Ok(b'R')) {
        close_fds(&[go[1], in_pipe[1], out_pipe[0], err_pipe[0]]);
        let _ = wait_for_pid(pid, 0);
        return Err("子进程未到达同步屏障".into());
    }

    let setup = (|| -> Result<(PinnedIdentity, i32)> {
        let pinned = read_bsd_info(pid)?;
        if pinned.pid != pid
            || pinned.ppid != parent_pid
            || pinned.pgid != pid
            || pinned.uid != parent_uid
            || pinned.start == (0, 0)
        {
            return Err(format!("初始进程身份核验失败: {pinned:?}").into());
        }
        if unsafe { getpgid(pid) } != pid {
            return Err("初始进程组归属未确认".into());
        }
        before_exec(pinned)?;
        let kq = register_proc_kqueue(pid)?;
        Ok((pinned, kq))
    })();

    let (pinned, kq) = match setup {
        Ok(v) => v,
        Err(e) => {
            close_fds(&[go[1], in_pipe[1], out_pipe[0], err_pipe[0]]);
            let _ = wait_for_pid(pid, 0);
            return Err(e);
        }
    };

    if let Err(e) = write_byte_all(go[1], b'G') {
        close_fds(&[go[1], kq, in_pipe[1], out_pipe[0], err_pipe[0]]);
        let _ = wait_for_pid(pid, 0);
        return Err(e.into());
    }
    close_fds(&[go[1]]);

    // SAFETY: each fd is exclusively owned here and released once by File::drop.
    let stdin_file = unsafe { File::from_raw_fd(in_pipe[1]) };
    let stdout_file = unsafe { File::from_raw_fd(out_pipe[0]) };
    let stderr_file = unsafe { File::from_raw_fd(err_pipe[0]) };
    Ok((pinned, kq, stdin_file, stdout_file, stderr_file))
}

fn classify_honest_verdict(
    exit_confirmed: bool,
    kqueue_error: Option<&str>,
    zombie_pgrp: &[ResidualMember],
    zombie_children: &[ResidualMember],
    pgrp_empty_after_reap: Option<bool>,
) -> HonestStopVerdict {
    if !zombie_pgrp.is_empty()
        || !zombie_children.is_empty()
        || pgrp_empty_after_reap == Some(false)
    {
        return HonestStopVerdict::KnownResidualDetected;
    }
    if !exit_confirmed || kqueue_error.is_some() || pgrp_empty_after_reap != Some(true) {
        return HonestStopVerdict::ExitUncertain;
    }
    HonestStopVerdict::PgrpConfirmedResidualsUnknown
}

/// Shared production-capable `ObserveOnly` session handle for Darwin.
///
/// Supports both interactive stdio JSON-RPC ownership (`spawn_interactive`)
/// and line-captured execution (`spawn_captured`). Callers must always invoke
/// `close_and_observe()` explicitly; `Drop` only performs best-effort cleanup
/// and never fabricates a clean exit verdict.
pub(crate) struct ObserveOnlySession {
    pinned: PinnedIdentity,
    kq: i32,
    telemetry: ProcTelemetry,
    reaped: bool,
    forced: bool,
    identity_reverified_before_kill: Option<bool>,
    captured_stdin: Option<File>,
    stdout_eof: Option<Arc<AtomicBool>>,
    stderr_eof: Option<Arc<AtomicBool>>,
    stdout_lines: Option<Arc<Mutex<Vec<String>>>>,
    stderr_lines: Option<Arc<Mutex<Vec<String>>>>,
    stdout_thread: Option<JoinHandle<()>>,
    stderr_thread: Option<JoinHandle<()>>,
}

impl ObserveOnlySession {
    /// Spawns an interactive `ObserveOnly` session and hands stdio pipes to the caller.
    pub(crate) fn spawn_interactive(
        exe: &Path,
        args: &[&str],
        env: &[(String, String)],
        cwd: &Path,
    ) -> Result<(Self, File, File, File)> {
        Self::spawn_guarded(exe, args, env, cwd, |_| Ok(()))
    }

    pub(crate) fn spawn_guarded(
        exe: &Path,
        args: &[&str],
        env: &[(String, String)],
        cwd: &Path,
        before_exec: impl FnOnce(PinnedIdentity) -> Result<()>,
    ) -> Result<(Self, File, File, File)> {
        let (pinned, kq, stdin, stdout, stderr) =
            spawn_session_before_exec(exe, args, env, cwd, before_exec)?;
        let session = Self {
            pinned,
            kq,
            telemetry: ProcTelemetry::default(),
            reaped: false,
            forced: false,
            identity_reverified_before_kill: None,
            captured_stdin: None,
            stdout_eof: None,
            stderr_eof: None,
            stdout_lines: None,
            stderr_lines: None,
            stdout_thread: None,
            stderr_thread: None,
        };
        Ok((session, stdin, stdout, stderr))
    }

    /// Spawns an `ObserveOnly` session with bounded stdout/stderr line capture.
    #[allow(dead_code)]
    pub(crate) fn spawn_captured(
        exe: &Path,
        args: &[&str],
        env: &[(String, String)],
        cwd: &Path,
    ) -> Result<Self> {
        let (pinned, kq, stdin, stdout, stderr) = spawn_session_locked(exe, args, env, cwd)?;
        let stdout_eof = Arc::new(AtomicBool::new(false));
        let stderr_eof = Arc::new(AtomicBool::new(false));
        let stdout_lines = Arc::new(Mutex::new(Vec::new()));
        let stderr_lines = Arc::new(Mutex::new(Vec::new()));
        let stdout_thread = Some(spawn_line_reader(
            stdout,
            Arc::clone(&stdout_eof),
            Arc::clone(&stdout_lines),
        ));
        let stderr_thread = Some(spawn_line_reader(
            stderr,
            Arc::clone(&stderr_eof),
            Arc::clone(&stderr_lines),
        ));
        Ok(Self {
            pinned,
            kq,
            telemetry: ProcTelemetry::default(),
            reaped: false,
            forced: false,
            identity_reverified_before_kill: None,
            captured_stdin: Some(stdin),
            stdout_eof: Some(stdout_eof),
            stderr_eof: Some(stderr_eof),
            stdout_lines: Some(stdout_lines),
            stderr_lines: Some(stderr_lines),
            stdout_thread,
            stderr_thread,
        })
    }

    pub(crate) fn pinned(&self) -> PinnedIdentity {
        self.pinned
    }

    pub(crate) fn poll_kqueue(&mut self) {
        drain_proc_kqueue(self.kq, self.pinned.pid, &mut self.telemetry);
    }

    pub(crate) fn force_kill_group(&mut self) -> Result<bool> {
        if self.reaped {
            return Ok(false);
        }
        self.forced = true;
        let (verified, signaled) = reverify_and_kill_pgrp(&self.pinned)?;
        self.identity_reverified_before_kill = Some(verified);
        Ok(signaled)
    }

    /// A pinned child is live only if the kernel still identifies it as ours
    /// and a non-consuming wait reports no pending exit. Never signal or reap.
    pub(crate) fn running(&self) -> Option<bool> {
        if self.reaped {
            return Some(false);
        }
        let mut si = SigInfo::default();
        // SAFETY: valid local siginfo storage and WNOWAIT, scoped to this child.
        let rc = unsafe {
            waitid(P_PID, self.pinned.pid as u32, &mut si, WEXITED | WNOHANG | WNOWAIT)
        };
        if rc != 0 {
            return None;
        }
        if si.si_pid == self.pinned.pid && si.si_code != 0 {
            return Some(false);
        }
        let current = read_bsd_info(self.pinned.pid).ok()?;
        verify_identity_match(&self.pinned, &current).ok()?.then_some(true)
    }

    /// Explicit shutdown, zombie-pinned residual inspection, and honest verdict.
    pub(crate) fn close_and_observe(
        self,
        graceful: Duration,
        kill_timeout: Duration,
        external_pipes_drained: bool,
    ) -> ObserveOnlyReport {
        self.close_retaining_owner(graceful, kill_timeout, external_pipes_drained).0
    }

    /// Only return the original kernel owner for an unreaped child. A caller
    /// can never reconstruct this authority from a PID or a persisted record.
    pub(crate) fn close_retaining_owner(
        mut self,
        graceful: Duration,
        kill_timeout: Duration,
        external_pipes_drained: bool,
    ) -> (ObserveOnlyReport, Option<Self>) {
        self.captured_stdin.take();
        let total = graceful.saturating_add(kill_timeout);
        let start = Instant::now();
        let mut zombie_pinned = false;

        while start.elapsed() < total {
            self.poll_kqueue();
            if !zombie_pinned {
                let mut si = SigInfo::default();
                let rc = unsafe {
                    waitid(
                        P_PID,
                        self.pinned.pid as u32,
                        &mut si,
                        WEXITED | WNOHANG | WNOWAIT,
                    )
                };
                if rc == 0 && si.si_pid == self.pinned.pid && si.si_code != 0 {
                    let _ = CLD_EXITED;
                    zombie_pinned = true;
                } else if !self.forced && start.elapsed() >= graceful {
                    let _ = self.force_kill_group();
                }
            }
            let captured_drained = match (&self.stdout_eof, &self.stderr_eof) {
                (Some(o), Some(e)) => o.load(Ordering::Acquire) && e.load(Ordering::Acquire),
                _ => true,
            };
            if zombie_pinned && captured_drained {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }

        self.poll_kqueue();

        let (zombie_pgrp_members, zombie_child_members, root, exit_confirmed, pgrp_empty_after_reap) =
            if zombie_pinned {
                let (pgrp, children) = zombie_pin_and_scan(&self.pinned, &mut self.telemetry);
                // A leader can exit first. Keep it unreaped through the
                // existing identity check; never reconstruct authority from
                // an exit marker or signal a group after releasing the pin.
                if !pgrp.is_empty() && !self.forced && self.pinned.pid == self.pinned.pgid {
                    self.forced = true;
                    if let Ok((verified, _)) = signal_owned_group(&self.pinned, true) {
                        self.identity_reverified_before_kill = Some(verified);
                    }
                }
                match wait_for_pid(self.pinned.pid, 0) {
                    Ok(Some(status)) => {
                        self.reaped = true;
                        let root = format_wait_status_code(status);
                        let pgrp_empty = probe_pgrp_empty(self.pinned.pgid);
                        (pgrp, children, root, true, pgrp_empty)
                    }
                    _ => (pgrp, children, "UNKNOWN".into(), false, None),
                }
            } else {
                let _ = self.force_kill_group();
                if let Ok(Some(status)) = wait_for_pid(self.pinned.pid, WNOHANG) {
                    self.reaped = true;
                    let root = format_wait_status_code(status);
                    let pgrp_empty = probe_pgrp_empty(self.pinned.pgid);
                    (Vec::new(), Vec::new(), root, false, pgrp_empty)
                } else {
                    (Vec::new(), Vec::new(), "UNKNOWN".into(), false, None)
                }
            };

        if let Some(h) = self.stdout_thread.take() {
            let _ = h.join();
        }
        if let Some(h) = self.stderr_thread.take() {
            let _ = h.join();
        }
        let pipes_drained = match (&self.stdout_eof, &self.stderr_eof) {
            (Some(o), Some(e)) => o.load(Ordering::Acquire) && e.load(Ordering::Acquire),
            _ => external_pipes_drained,
        };
        let stdout_lines = self
            .stdout_lines
            .as_ref()
            .map(|l| l.lock().unwrap_or_else(|e| e.into_inner()).clone())
            .unwrap_or_default();
        let stderr_lines = self
            .stderr_lines
            .as_ref()
            .map(|l| l.lock().unwrap_or_else(|e| e.into_inner()).clone())
            .unwrap_or_default();

        let verdict = classify_honest_verdict(
            exit_confirmed,
            self.telemetry.kqueue_error.as_deref(),
            &zombie_pgrp_members,
            &zombie_child_members,
            pgrp_empty_after_reap,
        );

        let report = ObserveOnlyReport {
            pinned: self.pinned,
            identity_reverified_before_kill: self.identity_reverified_before_kill,
            forced: self.forced,
            root,
            exit_confirmed,
            pipes_drained,
            fork_observed: self.telemetry.fork_observed,
            initial_exec_observed: self.telemetry.initial_exec_observed,
            post_launch_exec_observed: self.telemetry.post_launch_exec_observed,
            kqueue_error: self.telemetry.kqueue_error.clone(),
            zombie_pgrp_members,
            zombie_child_members,
            pgrp_empty_after_reap,
            verdict,
            stdout_lines,
            stderr_lines,
        };
        (report, (!self.reaped).then_some(self))
    }
}

impl Drop for ObserveOnlySession {
    fn drop(&mut self) {
        if !self.reaped {
            let _ = reverify_and_kill_pgrp(&self.pinned);
            let _ = wait_for_pid(self.pinned.pid, WNOHANG);
            self.reaped = true;
        }
        if self.kq >= 0 {
            unsafe {
                close(self.kq);
            }
            self.kq = -1;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn darwin_session_reads_valid_boot_uuid() {
        let boot = boot_session_uuid().expect("boot session uuid");
        assert!(valid_boot_uuid(&boot));
        assert!(!valid_boot_uuid("00000000-0000-0000-0000-000000000000"));
        assert!(!valid_boot_uuid("not-a-uuid"));
    }

    #[test]
    fn darwin_session_honest_verdicts_never_claim_completeness() {
        assert_eq!(
            HonestStopVerdict::PgrpConfirmedResidualsUnknown.as_lease_state(),
            "TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN"
        );
        assert_eq!(
            HonestStopVerdict::KnownResidualDetected.as_lease_state(),
            "TIER1A_KNOWN_RESIDUAL_DETECTED"
        );
        assert_eq!(
            HonestStopVerdict::ExitUncertain.as_lease_state(),
            "QUARANTINED"
        );
        for v in [
            HonestStopVerdict::PgrpConfirmedResidualsUnknown,
            HonestStopVerdict::KnownResidualDetected,
            HonestStopVerdict::ExitUncertain,
        ] {
            assert_ne!(v.as_lease_state(), "CHAT_ONLY_QUIESCED");
            assert_ne!(v.as_lease_state(), "KNOWN_SET_EXITED");
        }
    }

    #[test]
    fn darwin_session_clean_exit_reports_residuals_unknown() {
        let session = ObserveOnlySession::spawn_captured(
            Path::new("/bin/echo"),
            &["LIBRAVION_DARWIN_SESSION_OK"],
            &[],
            Path::new("/tmp"),
        )
        .expect("spawn echo");
        let pinned = session.pinned();
        assert!(pinned.pid > 0);
        assert_eq!(pinned.pgid, pinned.pid);
        assert_ne!(pinned.start, (0, 0));

        let report = session.close_and_observe(
            Duration::from_secs(2),
            Duration::from_secs(2),
            true,
        );
        assert!(report.exit_confirmed);
        assert_eq!(report.root, "WAIT:0");
        assert!(report.pipes_drained);
        assert_eq!(
            report.verdict,
            HonestStopVerdict::PgrpConfirmedResidualsUnknown
        );
        assert!(report
            .stdout_lines
            .iter()
            .any(|l| l.contains("LIBRAVION_DARWIN_SESSION_OK")));
    }

    #[test]
    fn darwin_session_stubborn_child_is_reverified_killed_and_observed() {
        let session = ObserveOnlySession::spawn_captured(
            Path::new("/bin/sleep"),
            &["10"],
            &[],
            Path::new("/tmp"),
        )
        .expect("spawn sleep");
        let report = session.close_and_observe(
            Duration::from_millis(80),
            Duration::from_secs(2),
            true,
        );
        assert!(report.forced);
        assert_eq!(report.identity_reverified_before_kill, Some(true));
        assert!(report.exit_confirmed);
        assert_eq!(
            report.verdict,
            HonestStopVerdict::PgrpConfirmedResidualsUnknown
        );
        assert!(report.root.starts_with("WAIT:signal:"));
    }

    #[test]
    fn darwin_session_pgrp_residual_classifies_known_residual() {
        let member = ResidualMember {
            identity: PinnedIdentity {
                pid: 42,
                ppid: 1,
                pgid: 10,
                uid: 0,
                start: (1, 2),
            },
            source: ResidualSource::Pgrp,
        };
        assert_eq!(
            classify_honest_verdict(true, None, &[member], &[], Some(false)),
            HonestStopVerdict::KnownResidualDetected
        );
        assert_eq!(
            classify_honest_verdict(false, None, &[], &[], Some(true)),
            HonestStopVerdict::ExitUncertain
        );
        assert_eq!(
            classify_honest_verdict(true, Some("kevent fail"), &[], &[], Some(true)),
            HonestStopVerdict::ExitUncertain
        );
        assert_eq!(
            classify_honest_verdict(true, None, &[], &[], Some(true)),
            HonestStopVerdict::PgrpConfirmedResidualsUnknown
        );
    }
}

#[cfg(test)]
#[test]
fn exited_leader_does_not_abandon_its_verified_process_group() {
    let dir = tempfile::tempdir().unwrap();
    let (session, stdin, stdout, stderr) = ObserveOnlySession::spawn_interactive(
        Path::new("/bin/sh"), &["-c", "/bin/sleep 8 & exit 0"], &[], &dir.path().canonicalize().unwrap()
    ).unwrap();
    drop((stdin, stdout, stderr));
    let (report, _) = session.close_retaining_owner(Duration::from_millis(500), Duration::from_secs(1), false);
    assert!(report.exit_confirmed);
    assert_eq!(report.identity_reverified_before_kill, Some(true), "{report:?}");
    let until = Instant::now() + Duration::from_secs(2);
    while probe_pgrp_empty(report.pinned.pgid) != Some(true) && Instant::now() < until {
        thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(probe_pgrp_empty(report.pinned.pgid), Some(true));
}

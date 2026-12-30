//! Strictly `#[cfg(test)]` architecture-correction falsification prototypes
//! for Issue #32 (`8068591149`) and Issue #31 (`8068590602`).
//!
//! Preserves frozen `containment.rs` (`22b8b43e`) and Grok Build audit (`3ddf45c6`)
//! untouched. Compiles zero code into shipped release artifacts and executes
//! zero real Provider binaries, credentials, OAuth flows, or production ledgers.

use super::{
    containment::{ContainedChild, ContainmentPolicy, ContainmentReport},
    decision, h1_probe, home, ledger::Ledger, recovery, trust, Profile, Result,
};
use sha2::{Digest, Sha256};
use std::{
    ffi::c_void,
    fs::{self, DirBuilder},
    os::unix::fs::{DirBuilderExt, PermissionsExt},
    path::{Path, PathBuf},
    process::Command,
    sync::atomic::{AtomicU64, Ordering},
    thread,
    time::{Duration, Instant},
};

const EAGAIN: i32 = 35;
const ESRCH: i32 = 3;
const SIGKILL: i32 = 9;
const WIFEXITED_MASK: i32 = 0x7f;
const RLIMIT_NPROC: i32 = 7;

#[repr(C)]
#[derive(Clone, Copy)]
struct RLimit {
    rlim_cur: u64,
    rlim_max: u64,
}

extern "C" {
    fn fork() -> i32;
    fn _exit(status: i32) -> !;
    fn pipe(fds: *mut i32) -> i32;
    fn fcntl(fd: i32, cmd: i32, ...) -> i32;
    fn read(fd: i32, buf: *mut c_void, count: usize) -> isize;
    fn write(fd: i32, buf: *const c_void, count: usize) -> isize;
    fn close(fd: i32) -> i32;
    fn setsid() -> i32;
    fn setrlimit(resource: i32, rlp: *const RLimit) -> i32;
    fn waitpid(pid: i32, status: *mut i32, options: i32) -> i32;
    fn kill(pid: i32, sig: i32) -> i32;
    fn getpgid(pid: i32) -> i32;
}

const F_GETFD: i32 = 1;
const F_SETFD: i32 = 2;
const FD_CLOEXEC: i32 = 1;

static COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ExecutionTier {
    ChatOnlyStrict,
    EngineeringPersonalP1,
    EngineeringPersonalSplitP2A,
    #[allow(dead_code)]
    FutureMicroVmIsolated,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum MacStopVerdict {
    PgrpConfirmedResidualsUnknown,
    KnownResidualDetected,
    ExitUncertainQuarantined,
    #[allow(dead_code)]
    HostCrashQuarantined,
    VmBoundaryDestroyed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct StopEvaluation {
    verdict: MacStopVerdict,
    complete_tree_proven: bool,
    pgrp_empty_observed: bool,
    residual_count: usize,
}

/// Evaluates stop honesty for each execution tier.
///
/// Invariant: for every non-VM macOS tier, `complete_tree_proven` MUST remain
/// `false`. Only a future destroyed MicroVM boundary can assert complete
/// containment of arbitrary child processes.
fn evaluate_mac_stop_verdict(tier: ExecutionTier, report: &ContainmentReport) -> StopEvaluation {
    let residual_count = report.zombie_pgrp_members.len() + report.zombie_child_members.len();
    let pgrp_empty_observed =
        residual_count == 0 && report.post_reap_group == decision::GroupState::EmptyObserved;

    if tier == ExecutionTier::FutureMicroVmIsolated {
        let ok = report.exit_confirmed && report.kqueue_error.is_none() && residual_count == 0;
        return StopEvaluation {
            verdict: if ok {
                MacStopVerdict::VmBoundaryDestroyed
            } else {
                MacStopVerdict::ExitUncertainQuarantined
            },
            complete_tree_proven: ok,
            pgrp_empty_observed,
            residual_count,
        };
    }

    let verdict = if residual_count > 0 || report.post_reap_group == decision::GroupState::KnownResidual {
        MacStopVerdict::KnownResidualDetected
    } else if !report.exit_confirmed
        || report.forced
        || report.kqueue_error.is_some()
        || !pgrp_empty_observed
    {
        MacStopVerdict::ExitUncertainQuarantined
    } else {
        MacStopVerdict::PgrpConfirmedResidualsUnknown
    };

    StopEvaluation {
        verdict,
        complete_tree_proven: false,
        pgrp_empty_observed,
        residual_count,
    }
}

/// Prototype host-side tool broker for P2-A (Control/Execution Split).
/// Keeps Provider control plane in `ZeroForkSessionLock` while executing
/// explicitly approved tools inside a canonicalized workspace with stripped env.
struct HostToolBroker {
    workspace_canonical: PathBuf,
    tmp_dir: PathBuf,
}

enum BrokerRequest<'a> {
    ReadWorkspaceFile {
        rel_path: &'a str,
        approved: bool,
    },
    RunApprovedShell {
        executable: &'a Path,
        args: &'a [&'a str],
        approved: bool,
    },
}

enum BrokerOutput {
    FileText(String),
    Shell(ContainmentReport),
}

impl HostToolBroker {
    fn new(workspace: &Path, tmp_dir: &Path) -> Result<Self> {
        let workspace_canonical = workspace.canonicalize()?;
        if !workspace_canonical.is_dir() {
            return Err("workspace must be a directory".into());
        }
        Ok(Self {
            workspace_canonical,
            tmp_dir: tmp_dir.to_path_buf(),
        })
    }

    fn resolve_within_workspace(&self, rel_path: &str) -> Result<PathBuf> {
        let p = Path::new(rel_path);
        if p.is_absolute()
            || rel_path.is_empty()
            || p.components()
                .any(|c| matches!(c, std::path::Component::ParentDir))
        {
            return Err("path escapes workspace".into());
        }
        let joined = self.workspace_canonical.join(p);
        let canonical = joined.canonicalize()?;
        if !canonical.starts_with(&self.workspace_canonical) {
            return Err("canonical path escapes workspace".into());
        }
        Ok(canonical)
    }

    fn stripped_tool_env(&self) -> Vec<(String, String)> {
        // Explicitly omit CODEX_HOME, CODEX_SQLITE_HOME, OPENAI_API_KEY, DYLD_*.
        vec![
            ("PATH".to_owned(), "/usr/bin:/bin".to_owned()),
            ("LANG".to_owned(), "en_US.UTF-8".to_owned()),
            (
                "TMPDIR".to_owned(),
                self.tmp_dir.to_string_lossy().into_owned(),
            ),
        ]
    }

    fn execute(&self, req: BrokerRequest<'_>) -> Result<BrokerOutput> {
        match req {
            BrokerRequest::ReadWorkspaceFile { rel_path, approved } => {
                if !approved {
                    return Err("tool call rejected: approval required".into());
                }
                let target = self.resolve_within_workspace(rel_path)?;
                let content = fs::read_to_string(target)?;
                Ok(BrokerOutput::FileText(content))
            }
            BrokerRequest::RunApprovedShell {
                executable,
                args,
                approved,
            } => {
                if !approved {
                    return Err("tool call rejected: approval required".into());
                }
                let env = self.stripped_tool_env();
                let child = ContainedChild::spawn(
                    executable,
                    args,
                    &env,
                    &self.workspace_canonical,
                    ContainmentPolicy::ObserveOnlySessionLock,
                )?;
                let report =
                    child.close_and_observe(Duration::from_secs(3), Duration::from_secs(5))?;
                Ok(BrokerOutput::Shell(report))
            }
        }
    }
}

struct TempArchDir(PathBuf);

impl TempArchDir {
    fn new(tag: &str) -> Self {
        let seq = COUNTER.fetch_add(1, Ordering::Relaxed);
        let pid = std::process::id();
        let path = PathBuf::from(format!("/private/tmp/libravion-r2-arch-{tag}-{pid}-{seq}"));
        let _ = fs::remove_dir_all(&path);
        DirBuilder::new()
            .mode(0o700)
            .create(&path)
            .expect("create private arch dir");
        Self(path)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempArchDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Ensures any detached test PID written to a marker file is killed and gone.
struct MarkerPidsGuard(Vec<PathBuf>);

impl MarkerPidsGuard {
    fn read_pids(path: &Path) -> Vec<i32> {
        let Ok(text) = fs::read_to_string(path) else {
            return Vec::new();
        };
        text.lines()
            .filter_map(|line| line.trim().parse::<i32>().ok())
            .filter(|pid| *pid > 1)
            .collect()
    }

    fn kill_all(&self) {
        for path in &self.0 {
            for pid in Self::read_pids(path) {
                unsafe {
                    let _ = kill(pid, SIGKILL);
                }
            }
        }
        let deadline = Instant::now() + Duration::from_secs(2);
        while Instant::now() < deadline {
            let mut any_alive = false;
            for path in &self.0 {
                for pid in Self::read_pids(path) {
                    let rc = unsafe { kill(pid, 0) };
                    if rc == 0 {
                        any_alive = true;
                    }
                }
            }
            if !any_alive {
                return;
            }
            thread::sleep(Duration::from_millis(20));
        }
    }
}

impl Drop for MarkerPidsGuard {
    fn drop(&mut self) {
        self.kill_all();
    }
}

fn compile_c_peer(dir: &Path, name: &str, source: &str) -> PathBuf {
    let src = dir.join(format!("{name}.c"));
    let bin = dir.join(name);
    fs::write(&src, source).expect("write C source");
    let status = Command::new("/usr/bin/cc")
        .args([
            "-O2",
            "-Wall",
            "-Wextra",
            "-o",
            bin.to_str().unwrap(),
            src.to_str().unwrap(),
        ])
        .status()
        .expect("invoke /usr/bin/cc");
    assert!(status.success(), "cc failed for {name}");
    bin
}

fn current_audit_asid(dir: &Path) -> u32 {
    let probe = compile_c_peer(
        dir,
        "probe_parent_asid",
        r#"
#include <stdint.h>
#include <stdio.h>
#include <string.h>
extern int getaudit_addr(void *auditinfo_addr, int length);
int main(void) {
    unsigned char buf[48];
    memset(buf, 0, sizeof(buf));
    if (getaudit_addr(buf, (int)sizeof(buf)) != 0) return 1;
    uint32_t asid = 0;
    memcpy(&asid, buf + 36, sizeof(asid));
    printf("%u\n", asid);
    return 0;
}
"#,
    );
    let out = Command::new(&probe).output().expect("run probe_parent_asid");
    assert!(out.status.success(), "probe_parent_asid failed");
    String::from_utf8_lossy(&out.stdout)
        .trim()
        .parse::<u32>()
        .expect("parse parent asid")
}

fn wait_for_file_pid(path: &Path, timeout: Duration) -> i32 {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if let Some(pid) = MarkerPidsGuard::read_pids(path).first().copied() {
            return pid;
        }
        thread::sleep(Duration::from_millis(10));
    }
    panic!("timed out waiting for marker PID at {}", path.display());
}

fn sha256_hex(bytes: &[u8]) -> String {
    trust::hex(&Sha256::digest(bytes))
}

#[test]
fn r2_arch_falsify_zerofork_blocks_codex_style_shell_and_seatbelt_tool_exec() {
    let dir = TempArchDir::new("zf-tool-fail");
    let peer = compile_c_peer(
        dir.path(),
        "peer_zf_tool",
        r#"
#include <errno.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/wait.h>
extern char **environ;
int main(void) {
    /* Synthetic handshake succeeds entirely in-process. */
    puts("HANDSHAKE_OK:initialize,config/read,configRequirements/read");
    fflush(stdout);

    pid_t p1 = -1;
    char *argv_sh[] = {"/bin/sh", "-c", "echo SHOULD_NOT_RUN", NULL};
    int rc_sh = posix_spawn(&p1, "/bin/sh", NULL, NULL, argv_sh, environ);

    pid_t p2 = -1;
    char *argv_sb[] = {"/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)", "/usr/bin/true", NULL};
    int rc_sb = posix_spawn(&p2, "/usr/bin/sandbox-exec", NULL, NULL, argv_sb, environ);

    printf("SPAWN_SH=%d SPAWN_SB=%d\n", rc_sh, rc_sb);
    fflush(stdout);
    return 0;
}
"#,
    );

    let env = vec![
        ("PATH".to_owned(), "/usr/bin:/bin".to_owned()),
        ("LANG".to_owned(), "en_US.UTF-8".to_owned()),
    ];
    let child = ContainedChild::spawn(
        &peer,
        &[],
        &env,
        dir.path(),
        ContainmentPolicy::ZeroForkSessionLock,
    )
    .expect("spawn zero-fork peer");
    let report = child
        .close_and_observe(Duration::from_secs(3), Duration::from_secs(5))
        .expect("close zero-fork peer");

    let joined = report.stdout_lines.join("\n");
    assert!(
        joined.contains("HANDSHAKE_OK:initialize,config/read,configRequirements/read"),
        "expected in-process handshake to pass, got: {joined}"
    );
    assert!(
        joined.contains(&format!("SPAWN_SH={EAGAIN}"))
            && joined.contains(&format!("SPAWN_SB={EAGAIN}")),
        "expected both shell and sandbox-exec posix_spawn to fail with EAGAIN={EAGAIN}, got: {joined}"
    );
    assert!(!report.fork_observed, "zero-fork must prevent kernel forks");
    assert_eq!(report.root, decision::RootStatus::ExitedZero);
}

#[test]
fn r2_arch_falsify_p1_pgrp_kill_misses_codex_style_setsid_shell_child() {
    let dir = TempArchDir::new("p1-setsid-escape");
    let single_marker = dir.path().join("single.pid");
    let double_marker = dir.path().join("double.pid");
    let _guard = MarkerPidsGuard(vec![single_marker.clone(), double_marker.clone()]);

    let peer = compile_c_peer(
        dir.path(),
        "peer_p1_setsid",
        r#"
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

static void close_inherited_fds(void) {
    int maxfd = 64;
    for (int fd = 3; fd < maxfd; fd++) {
        close(fd);
    }
    int devnull = open("/dev/null", O_RDWR);
    if (devnull >= 0) {
        dup2(devnull, 0);
        dup2(devnull, 1);
        dup2(devnull, 2);
        if (devnull > 2) close(devnull);
    }
}

static void write_pid(const char *path, pid_t pid) {
    int fd = open(path, O_WRONLY | O_CREAT | O_TRUNC, 0600);
    if (fd >= 0) {
        char buf[32];
        int n = snprintf(buf, sizeof(buf), "%d\n", (int)pid);
        if (n > 0) (void)write(fd, buf, (size_t)n);
        close(fd);
    }
}

int main(int argc, char **argv) {
    if (argc < 3) return 2;
    const char *single_path = argv[1];
    const char *double_path = argv[2];

    /* 1. Single-fork setsid() child mimicking Codex ProcessMode::NewSession. */
    pid_t c1 = fork();
    if (c1 == 0) {
        setsid();
        close_inherited_fds();
        write_pid(single_path, getpid());
        sleep(5);
        _exit(0);
    }

    /* 2. Double-fork reparented setsid() grandchild. */
    pid_t mid = fork();
    if (mid == 0) {
        setsid();
        pid_t gc = fork();
        if (gc == 0) {
            close_inherited_fds();
            write_pid(double_path, getpid());
            sleep(5);
            _exit(0);
        }
        _exit(0);
    }

    char line[64];
    snprintf(line, sizeof(line), "READY:%d", (int)c1);
    puts(line);
    fflush(stdout);

    /* Wait for stdin EOF or SIGKILL. */
    char buf[16];
    while (read(0, buf, sizeof(buf)) > 0) {}
    return 0;
}
"#,
    );

    let env = vec![("PATH".to_owned(), "/usr/bin:/bin".to_owned())];
    let mut child = ContainedChild::spawn(
        &peer,
        &[
            single_marker.to_str().unwrap(),
            double_marker.to_str().unwrap(),
        ],
        &env,
        dir.path(),
        ContainmentPolicy::ObserveOnlySessionLock,
    )
    .expect("spawn p1 peer");

    let root_pgid = child.pinned_identity().pgid;
    let first_line = child
        .wait_for_initial_exec_and_line(Duration::from_secs(3))
        .expect("wait READY");
    assert!(first_line.starts_with("READY:"), "unexpected: {first_line}");

    let single_pid = wait_for_file_pid(&single_marker, Duration::from_secs(2));
    let double_pid = wait_for_file_pid(&double_marker, Duration::from_secs(2));
    let single_pgid = unsafe { getpgid(single_pid) };
    let double_pgid = unsafe { getpgid(double_pid) };
    assert_ne!(single_pgid, root_pgid, "setsid child escaped root pgrp");
    assert_ne!(double_pgid, root_pgid, "grandchild escaped root pgrp");

    /* Kill root process group directly; detached setsid children must survive. */
    assert_eq!(unsafe { kill(-root_pgid, SIGKILL) }, 0);
    let report = child
        .close_and_observe(Duration::from_millis(100), Duration::from_secs(3))
        .expect("observe after pgrp SIGKILL");

    assert_eq!(
        unsafe { kill(single_pid, 0) },
        0,
        "detached single-fork setsid child survived kill(-root_pgid, SIGKILL)"
    );
    assert_eq!(
        unsafe { kill(double_pid, 0) },
        0,
        "reparented double-fork grandchild survived kill(-root_pgid, SIGKILL)"
    );
    assert!(
        report.fork_observed,
        "sticky NOTE_FORK must still flag fork activity"
    );
    assert!(
        !report
            .zombie_pgrp_members
            .iter()
            .any(|m| m.identity.pid == double_pid)
            && !report
                .zombie_child_members
                .iter()
                .any(|m| m.identity.pid == double_pid),
        "reparented double-fork grandchild must be invisible to pgrp/child scan"
    );

    _guard.kill_all();
    assert_eq!(unsafe { kill(single_pid, 0) }, -1);
    assert_eq!(
        std::io::Error::last_os_error().raw_os_error(),
        Some(ESRCH)
    );
    assert_eq!(unsafe { kill(double_pid, 0) }, -1);
    assert_eq!(
        std::io::Error::last_os_error().raw_os_error(),
        Some(ESRCH)
    );
}

#[test]
fn r2_arch_prototype_p2a_control_execution_split_isolates_home_and_allows_approved_tool() {
    let dir = TempArchDir::new("p2a-split");
    let fake_home = dir.path().join("fake-codex-home");
    let workspace = dir.path().join("workspace");
    let tool_tmp = dir.path().join("tool-tmp");
    for p in [&fake_home, &workspace, &tool_tmp] {
        DirBuilder::new().mode(0o700).create(p).unwrap();
    }
    fs::write(workspace.join("allowed.txt"), "hello-workspace\n").unwrap();
    fs::write(dir.path().join("escape.txt"), "secret-outside\n").unwrap();

    let control_peer = compile_c_peer(
        dir.path(),
        "peer_control_plane",
        r#"
#include <stdio.h>
int main(void) {
    puts("{\"method\":\"item/tool/call\",\"tool\":\"read_file\",\"path\":\"allowed.txt\"}");
    fflush(stdout);
    return 0;
}
"#,
    );
    let control_env = vec![
        ("PATH".to_owned(), "/usr/bin:/bin".to_owned()),
        (
            "CODEX_HOME".to_owned(),
            fake_home.to_string_lossy().into_owned(),
        ),
    ];
    let control_child = ContainedChild::spawn(
        &control_peer,
        &[],
        &control_env,
        dir.path(),
        ContainmentPolicy::ZeroForkSessionLock,
    )
    .expect("spawn control plane under ZeroFork");
    let control_report = control_child
        .close_and_observe(Duration::from_secs(2), Duration::from_secs(4))
        .expect("close control plane");
    assert!(
        !control_report.fork_observed,
        "control plane must remain fork-free"
    );
    assert!(
        control_report
            .stdout_lines
            .iter()
            .any(|l| l.contains("\"item/tool/call\"")),
        "expected item/tool/call from control plane"
    );
    assert_eq!(control_report.root, decision::RootStatus::ExitedZero);

    let broker = HostToolBroker::new(&workspace, &tool_tmp).expect("create broker");
    // Unapproved shell must fail closed.
    assert!(broker
        .execute(BrokerRequest::RunApprovedShell {
            executable: Path::new("/bin/sh"),
            args: &["-c", "echo NO"],
            approved: false,
        })
        .is_err());
    // Workspace escape read must fail closed.
    assert!(broker
        .execute(BrokerRequest::ReadWorkspaceFile {
            rel_path: "../escape.txt",
            approved: true,
        })
        .is_err());
    // Approved in-process workspace read succeeds with zero shell spawned.
    let BrokerOutput::FileText(content) = broker
        .execute(BrokerRequest::ReadWorkspaceFile {
            rel_path: "allowed.txt",
            approved: true,
        })
        .expect("read allowed.txt")
    else {
        panic!("expected FileText");
    };
    assert_eq!(content, "hello-workspace\n");

    // Approved shell runs with stripped env (no CODEX_HOME) in workspace.
    let BrokerOutput::Shell(tool_report) = broker
        .execute(BrokerRequest::RunApprovedShell {
            executable: Path::new("/bin/sh"),
            args: &["-c", "printf 'CODEX_HOME=%s|PWD=%s\\n' \"$CODEX_HOME\" \"$PWD\""],
            approved: true,
        })
        .expect("run approved shell")
    else {
        panic!("expected Shell output");
    };
    assert_eq!(tool_report.root, decision::RootStatus::ExitedZero);
    assert_eq!(tool_report.post_reap_group, decision::GroupState::EmptyObserved);
    let expected_pwd = workspace.canonicalize().unwrap();
    let out = tool_report.stdout_lines.join("\n");
    assert_eq!(
        out,
        format!("CODEX_HOME=|PWD={}", expected_pwd.display()),
        "CODEX_HOME must be stripped from tool execution plane"
    );
}

#[test]
fn r2_arch_falsify_p2a_execution_plane_still_has_rescape_and_audit_session_limits() {
    let dir = TempArchDir::new("p2a-limits");
    let workspace = dir.path().join("workspace");
    let tool_tmp = dir.path().join("tool-tmp");
    let marker = dir.path().join("tool-gc.pid");
    for p in [&workspace, &tool_tmp] {
        DirBuilder::new().mode(0o700).create(p).unwrap();
    }
    let _guard = MarkerPidsGuard(vec![marker.clone()]);

    let parent_asid = current_audit_asid(dir.path());
    let tool_peer = compile_c_peer(
        dir.path(),
        "peer_hostile_tool",
        r#"
#include <fcntl.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
extern int getaudit_addr(void *auditinfo_addr, int length);

static void close_inherited_fds(void) {
    for (int fd = 3; fd < 64; fd++) close(fd);
    int devnull = open("/dev/null", O_RDWR);
    if (devnull >= 0) {
        dup2(devnull, 0);
        dup2(devnull, 1);
        dup2(devnull, 2);
        if (devnull > 2) close(devnull);
    }
}

int main(int argc, char **argv) {
    if (argc < 2) return 2;
    unsigned char buf[48];
    memset(buf, 0, sizeof(buf));
    if (getaudit_addr(buf, (int)sizeof(buf)) != 0) return 3;
    uint32_t asid = 0;
    memcpy(&asid, buf + 36, sizeof(asid));
    printf("TOOL_ASID=%u\n", asid);
    fflush(stdout);

    pid_t mid = fork();
    if (mid == 0) {
        setsid();
        pid_t gc = fork();
        if (gc == 0) {
            close_inherited_fds();
            int fd = open(argv[1], O_WRONLY | O_CREAT | O_TRUNC, 0600);
            if (fd >= 0) {
                char out[32];
                int n = snprintf(out, sizeof(out), "%d\n", (int)getpid());
                if (n > 0) (void)write(fd, out, (size_t)n);
                close(fd);
            }
            sleep(5);
            _exit(0);
        }
        _exit(0);
    }
    return 0;
}
"#,
    );

    let broker = HostToolBroker::new(&workspace, &tool_tmp).expect("create broker");
    let BrokerOutput::Shell(report) = broker
        .execute(BrokerRequest::RunApprovedShell {
            executable: &tool_peer,
            args: &[marker.to_str().unwrap()],
            approved: true,
        })
        .expect("run hostile tool")
    else {
        panic!("expected Shell");
    };

    let gc_pid = wait_for_file_pid(&marker, Duration::from_secs(2));
    let out = report.stdout_lines.join("\n");
    assert_eq!(
        out,
        format!("TOOL_ASID={parent_asid}"),
        "setsid + stripped env does NOT sever Darwin security audit session"
    );
    assert!(
        report.fork_observed,
        "ObserveOnly records fork_observed=true (expected/non-discriminating for shell tools)"
    );
    assert!(
        report.zombie_pgrp_members.is_empty() && report.zombie_child_members.is_empty(),
        "reparented double-fork grandchild escapes zombie pgrp/child scan even under P2-A"
    );
    assert_eq!(
        unsafe { kill(gc_pid, 0) },
        0,
        "grandchild still alive after host execution plane exits"
    );
    _guard.kill_all();
    assert_eq!(unsafe { kill(gc_pid, 0) }, -1);
    assert_eq!(
        std::io::Error::last_os_error().raw_os_error(),
        Some(ESRCH)
    );
}

// The harness runs the process spawning tests concurrently, so a forked child
// can briefly share the inherited ledger lock with the parent.
//
// A contention reaches this helper as the boxed `std::fs::TryLockError::WouldBlock`
// that `Ledger::open` propagates, so the type is inspected and never its text:
// the Debug rendering is `"WouldBlock"` while the Display rendering is a full
// sentence ("lock acquisition failed because the operation would block"), so a
// textual match on either form is not a reliable test. Every other error is
// returned unchanged, and an exhausted budget fails explicitly instead of
// passing.
const LOCK_RETRY_BUDGET: usize = 200;
const LOCK_RETRY_DELAY: Duration = Duration::from_millis(10);

thread_local! {
    static LOCK_RETRIES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// Retries performed by this thread, so a test can prove that the retry branch
/// was actually entered.
fn lock_retries() -> usize {
    LOCK_RETRIES.with(|counter| counter.get())
}

/// Structured classification of a ledger lock contention.
///
/// The error chain is inspected instead of the rendered text: the boxed
/// `TryLockError::WouldBlock` and an `io::Error` of kind `WouldBlock` are
/// both recognised, and the chain is walked so a wrapped contention is still
/// found.
fn is_lock_contention(err: &(dyn std::error::Error + Send + Sync + 'static)) -> bool {
    let mut current: &(dyn std::error::Error + 'static) = err;
    loop {
        if let Some(lock) = current.downcast_ref::<std::fs::TryLockError>() {
            return matches!(lock, std::fs::TryLockError::WouldBlock);
        }
        if let Some(io) = current.downcast_ref::<std::io::Error>() {
            return io.kind() == std::io::ErrorKind::WouldBlock;
        }
        match current.source() {
            Some(next) => current = next,
            None => return false,
        }
    }
}

/// Opens the ledger, waiting out a real lock contention.
///
/// The retry is bounded: it stops after `LOCK_RETRY_BUDGET` attempts and
/// reports the contention instead of passing. An error that is not a lock
/// contention fails on the first attempt.
fn retry_would_block<T>(mut op: impl FnMut() -> Result<T>) -> Result<T> {
    for _ in 0..LOCK_RETRY_BUDGET {
        match op() {
            Ok(value) => return Ok(value),
            Err(err) if is_lock_contention(err.as_ref()) => {
                LOCK_RETRIES.with(|counter| counter.set(counter.get() + 1));
                thread::sleep(LOCK_RETRY_DELAY);
            }
            Err(err) => return Err(err),
        }
    }
    // The budget is exhausted. The contention is reported, never swallowed.
    Err("账本锁持续被占用".into())
}

#[test]
fn retry_would_block_recognises_a_contention_by_type_and_retries_it() {
    // The real contention is the boxed TryLockError; the classification must
    // not depend on how the error renders.
    let contention: Box<dyn std::error::Error + Send + Sync> =
        Box::new(std::fs::TryLockError::WouldBlock);
    assert!(is_lock_contention(contention.as_ref()));
    assert!(!is_lock_contention(&std::io::Error::other("账本锁持续被占用")));
    assert!(!is_lock_contention(
        &std::io::Error::new(std::io::ErrorKind::PermissionDenied, "not a contention")
    ));
    // A wrapped contention is still found through the chain.
    let wrapped: Box<dyn std::error::Error + Send + Sync> =
        Box::new(std::io::Error::new(std::io::ErrorKind::WouldBlock, "wrapped"));
    assert!(is_lock_contention(wrapped.as_ref()));

    let before = lock_retries();
    let mut attempts = 0usize;
    let value = retry_would_block(|| {
        attempts += 1;
        if attempts < 3 {
            Err(Box::new(std::fs::TryLockError::WouldBlock)
                as Box<dyn std::error::Error + Send + Sync>)
        } else {
            Ok(attempts)
        }
    })
    .expect("a structured contention must be retried");
    assert_eq!(value, 3);
    assert_eq!(
        lock_retries(),
        before + 2,
        "the retry branch must have been entered"
    );
}

#[test]
fn retry_would_block_fails_immediately_on_an_unrelated_error() {
    let before = lock_retries();
    let mut attempts = 0usize;
    let error = retry_would_block(|| -> Result<()> {
        attempts += 1;
        Err(Box::new(std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            "not a contention",
        )) as Box<dyn std::error::Error + Send + Sync>)
    })
    .expect_err("an unrelated error must not be retried");
    assert_eq!(attempts, 1, "an unrelated error must fail on the first attempt");
    assert_eq!(
        lock_retries(),
        before,
        "an unrelated error must not enter the retry branch"
    );
    assert!(error.to_string().contains("not a contention"));
}

#[test]
fn retry_would_block_reports_an_exhausted_budget_instead_of_passing() {
    let before = lock_retries();
    let mut attempts = 0usize;
    let error = retry_would_block(|| -> Result<()> {
        attempts += 1;
        Err(Box::new(std::fs::TryLockError::WouldBlock)
            as Box<dyn std::error::Error + Send + Sync>)
    })
    .expect_err("an exhausted retry budget must fail");
    assert_eq!(attempts, LOCK_RETRY_BUDGET, "the retry must stay bounded");
    assert_eq!(lock_retries(), before + LOCK_RETRY_BUDGET);
    assert!(
        error.to_string().contains("账本锁持续被占用"),
        "the exhaustion must be reported honestly: {error}"
    );
}

#[test]
fn r2_arch_verify_p3a_seatbelt_restrictive_nesting_and_enforcement_limits() {
    let dir = TempArchDir::new("p3a-sbpl");
    let real_dir = dir.path().canonicalize().expect("canonicalize p3a dir");
    let outer_denied = real_dir.join("outer_denied.txt");
    let outer_denied_s = outer_denied.to_string_lossy().into_owned();
    let inner_denied = real_dir.join("inner_denied.txt");
    let inner_denied_s = inner_denied.to_string_lossy().into_owned();

    let deny_write_outer = format!(
        "(version 1)(allow default)(deny file-write* (literal \"{outer_denied_s}\"))"
    );
    let deny_write_inner = format!(
        "(version 1)(allow default)(deny file-write* (literal \"{inner_denied_s}\"))"
    );
    let deny_default_min =
        "(version 1)(deny default)(allow process-exec)(allow file-read*)(allow sysctl-read)";
    let allow_default = "(version 1)(allow default)";
    let assert_apply_denied = |label: &str, out: &std::process::Output| {
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert_eq!(
            out.status.code(),
            Some(71),
            "{label}: expected exit 71 (EX_OSERR), got {:?}, stderr={stderr}",
            out.status.code()
        );
        assert!(
            stderr.contains("sandbox_apply: Operation not permitted"),
            "{label}: expected sandbox_apply denial in stderr, got: {stderr}"
        );
    };

    // Unconditional restrictive-nesting invariants (hold both unsandboxed and pre-sandboxed):
    // C5: outer (allow default) -> inner (deny file-write*)
    let c5 = Command::new("/usr/bin/sandbox-exec")
        .args([
            "-p",
            allow_default,
            "/usr/bin/sandbox-exec",
            "-p",
            &deny_write_inner,
            "/bin/sh",
            "-c",
            &format!("echo x > '{inner_denied_s}'"),
        ])
        .output()
        .expect("invoke C5");
    assert_apply_denied("C5_outer_allow_inner_deny_write", &c5);
    assert!(!inner_denied.exists());

    // C7: outer (allow default) -> inner restrictive (deny default)
    let c7 = Command::new("/usr/bin/sandbox-exec")
        .args([
            "-p",
            allow_default,
            "/usr/bin/sandbox-exec",
            "-p",
            deny_default_min,
            "/usr/bin/true",
        ])
        .output()
        .expect("invoke C7");
    assert_apply_denied("C7_outer_allow_inner_deny_default", &c7);

    // C4: outer (deny file-write*) -> inner (allow default)
    let c4 = Command::new("/usr/bin/sandbox-exec")
        .args([
            "-p",
            &deny_write_outer,
            "/usr/bin/sandbox-exec",
            "-p",
            allow_default,
            "/bin/sh",
            "-c",
            &format!("echo x > '{outer_denied_s}'"),
        ])
        .output()
        .expect("invoke C4");
    assert_apply_denied("C4_outer_deny_write_inner_allow", &c4);
    assert!(!outer_denied.exists());

    // Probe C1 to distinguish unsandboxed macOS host from pre-sandboxed test runner.
    let c1 = Command::new("/usr/bin/sandbox-exec")
        .args(["-p", allow_default, "/usr/bin/true"])
        .output()
        .expect("invoke C1");
    if c1.status.code() == Some(0) {
        eprintln!("UNSANDBOXED_HOST_BRANCH_EXECUTED=true");

        // C2 is a control with two empty allow profiles. On macOS 15.8.3
        // the second application is denied, while 27.3.1 allows it. Neither
        // outcome changes the mandatory restrictive denials in C4, C5 and C7.
        let system = Command::new("/usr/bin/sw_vers")
            .arg("-productVersion")
            .output()
            .expect("read macOS version for C2");
        assert!(system.status.success(), "cannot identify the C2 host");
        let version = std::str::from_utf8(&system.stdout).expect("macOS version").trim();
        let major: u32 = version.split('.').next().unwrap().parse().expect("macOS major version");
        let c2 = Command::new("/usr/bin/sandbox-exec")
            .args([
                "-p",
                allow_default,
                "/usr/bin/sandbox-exec",
                "-p",
                allow_default,
                "/usr/bin/true",
            ])
            .output()
            .expect("invoke C2");
        if major == 15 {
            assert_apply_denied("C2_nested_allow_allow_macos15", &c2);
        } else {
            assert_eq!(
                c2.status.code(),
                Some(0),
                "C2_nested_allow_allow: expected exit 0 on macOS {version}, got {:?} stderr={}",
                c2.status.code(),
                String::from_utf8_lossy(&c2.stderr)
            );
        }

        // C8: standalone deny-default profile succeeds (proves C7==71 is nesting denial).
        let c8 = Command::new("/usr/bin/sandbox-exec")
            .args(["-p", deny_default_min, "/usr/bin/true"])
            .output()
            .expect("invoke C8");
        assert_eq!(
            c8.status.code(),
            Some(0),
            "C8_single_deny_default_true: expected exit 0, got {:?} stderr={}",
            c8.status.code(),
            String::from_utf8_lossy(&c8.stderr)
        );

        // C3: single-layer deny file-write* actually blocks file creation.
        let c3 = Command::new("/usr/bin/sandbox-exec")
            .args([
                "-p",
                &deny_write_outer,
                "/bin/sh",
                "-c",
                &format!("echo x > '{outer_denied_s}'"),
            ])
            .output()
            .expect("invoke C3");
        assert_ne!(c3.status.code(), Some(0), "C3 must block denied write");
        assert!(!outer_denied.exists(), "C3 denied file must not exist");

        // C11: Codex-like deny-default SBPL with process-exec/process-fork still allows setsid().
        let setsid_peer = compile_c_peer(
            dir.path(),
            "peer_sbpl_setsid",
            r#"
#include <stdio.h>
#include <sys/wait.h>
#include <unistd.h>
int main(void) {
    pid_t pid = fork();
    if (pid < 0) return 2;
    if (pid == 0) {
        pid_t sid = setsid();
        if (sid < 0) _exit(3);
        puts("SBPL_SETSID_OK");
        fflush(stdout);
        _exit(0);
    }
    int st = 0;
    if (waitpid(pid, &st, 0) != pid) return 4;
    return (st == 0) ? 0 : 5;
}
"#,
        );
        let codex_like_sbpl = "(version 1)(deny default)(allow process-exec)(allow process-fork)(allow file-read*)(allow sysctl-read)(allow mach-lookup)";
        let c11 = Command::new("/usr/bin/sandbox-exec")
            .args(["-p", codex_like_sbpl, setsid_peer.to_str().unwrap()])
            .output()
            .expect("invoke C11");
        let c11_out = String::from_utf8_lossy(&c11.stdout);
        assert_eq!(
            c11.status.code(),
            Some(0),
            "C11_codex_like_sbpl_setsid: expected exit 0, got {:?} stderr={}",
            c11.status.code(),
            String::from_utf8_lossy(&c11.stderr)
        );
        assert!(
            c11_out.contains("SBPL_SETSID_OK"),
            "C11 expected SBPL_SETSID_OK, got: {c11_out}"
        );
    } else {
        // Pre-sandboxed runner: C1 itself must be rejected with exit 71 (never mask other errors).
        eprintln!("PRESANDBOXED_RUNNER_BRANCH_EXECUTED=true");
        assert_apply_denied("C1_presandboxed_single_allow", &c1);
    }

    // Even a clean report on any non-VM macOS tier never asserts complete tree proof.
    let synthetic = ContainmentReport {
        policy: ContainmentPolicy::ObserveOnlySessionLock,
        pinned: super::containment::PinnedIdentity {
            pid: 999,
            ppid: 1,
            pgid: 999,
            uid: 501,
            start: (1, 1),
        },
        identity_reverified_before_kill: None,
        forced: false,
        root: decision::RootStatus::ExitedZero,
        exit_confirmed: true,
        pipes_drained: true,
        fork_observed: false,
        initial_exec_observed: true,
        post_launch_exec_observed: false,
        kqueue_error: None,
        zombie_pgrp_members: Vec::new(),
        zombie_child_members: Vec::new(),
        post_reap_group: decision::GroupState::EmptyObserved,
        stdout_lines: Vec::new(),
        stderr_lines: Vec::new(),
    };
    let eval = evaluate_mac_stop_verdict(ExecutionTier::EngineeringPersonalP1, &synthetic);
    assert!(!eval.complete_tree_proven);
    assert_eq!(eval.verdict, MacStopVerdict::PgrpConfirmedResidualsUnknown);
}

#[test]
fn r2_arch_verify_pre_exec_barrier_abort_cleanup_and_explicit_stop_vs_drop() {
    let dir = TempArchDir::new("barrier-drop");
    let marker = dir.path().join("should-not-exist");

    // (a) Pre-exec rdy/go barrier abort exits 117 without running target work.
    let mut rdy = [-1i32; 2];
    let mut go = [-1i32; 2];
    unsafe {
        assert_eq!(pipe(rdy.as_mut_ptr()), 0);
        assert_eq!(pipe(go.as_mut_ptr()), 0);
        for fd in [rdy[0], rdy[1], go[0], go[1]] {
            let flags = fcntl(fd, F_GETFD);
            assert!(flags >= 0);
            assert_eq!(fcntl(fd, F_SETFD, flags | FD_CLOEXEC), 0);
        }
        let pid = fork();
        assert!(pid >= 0);
        if pid == 0 {
            close(rdy[0]);
            close(go[1]);
            if setsid() < 0 {
                _exit(114);
            }
            let lim = RLimit {
                rlim_cur: 0,
                rlim_max: 0,
            };
            if setrlimit(RLIMIT_NPROC, &lim) != 0 {
                _exit(115);
            }
            let b = b'R';
            if write(rdy[1], (&b as *const u8).cast(), 1) != 1 {
                _exit(116);
            }
            close(rdy[1]);
            let mut g = 0u8;
            let n = read(go[0], (&mut g as *mut u8).cast(), 1);
            if n != 1 || g != b'G' {
                _exit(117);
            }
            _exit(0);
        }
        close(rdy[1]);
        close(go[0]);
        let mut r = 0u8;
        assert_eq!(read(rdy[0], (&mut r as *mut u8).cast(), 1), 1);
        assert_eq!(r, b'R');
        close(rdy[0]);
        // Abort barrier by closing go[1] without writing 'G'.
        close(go[1]);
        let mut status = 0i32;
        assert_eq!(waitpid(pid, &mut status, 0), pid);
        assert_eq!(status & WIFEXITED_MASK, 0, "expected normal exit");
        assert_eq!((status >> 8) & 0xff, 117, "expected barrier abort exit 117");
        assert!(!marker.exists(), "marker must never be created on abort");
    }

    // (b) Drop without close_and_observe kills & reaps cleanly (no leak),
    //     while explicit close_and_observe returns full zombie-pinned CloseReport.
    let hanging = compile_c_peer(
        dir.path(),
        "peer_hang",
        r#"
#include <unistd.h>
int main(void) {
    sleep(30);
    return 0;
}
"#,
    );
    let env = vec![("PATH".to_owned(), "/usr/bin:/bin".to_owned())];
    let dropped = ContainedChild::spawn(
        &hanging,
        &[],
        &env,
        dir.path(),
        ContainmentPolicy::ZeroForkSessionLock,
    )
    .expect("spawn hanging peer for drop");
    let dropped_pid = dropped.pinned_identity().pid;
    drop(dropped);
    assert_eq!(unsafe { kill(dropped_pid, 0) }, -1);
    assert_eq!(
        std::io::Error::last_os_error().raw_os_error(),
        Some(ESRCH),
        "Drop must kill and reap child without leaving zombie/process"
    );

    let explicit = ContainedChild::spawn(
        &hanging,
        &[],
        &env,
        dir.path(),
        ContainmentPolicy::ZeroForkSessionLock,
    )
    .expect("spawn hanging peer for explicit close");
    let report = explicit
        .close_and_observe(Duration::from_millis(80), Duration::from_secs(3))
        .expect("explicit close_and_observe");
    assert!(report.forced);
    assert_eq!(report.identity_reverified_before_kill, Some(true));
    let eval = evaluate_mac_stop_verdict(ExecutionTier::ChatOnlyStrict, &report);
    assert_eq!(eval.verdict, MacStopVerdict::ExitUncertainQuarantined);
    assert!(!eval.complete_tree_proven);
}

#[test]
fn r2_arch_honest_stop_verdict_and_crash_recovery_contract_for_engineering_personal_mode() -> Result<()>
{
    let base_report = ContainmentReport {
        policy: ContainmentPolicy::ObserveOnlySessionLock,
        pinned: super::containment::PinnedIdentity {
            pid: 555,
            ppid: 1,
            pgid: 555,
            uid: 501,
            start: (10, 20),
        },
        identity_reverified_before_kill: None,
        forced: false,
        root: decision::RootStatus::ExitedZero,
        exit_confirmed: true,
        pipes_drained: true,
        fork_observed: false,
        initial_exec_observed: true,
        post_launch_exec_observed: false,
        kqueue_error: None,
        zombie_pgrp_members: Vec::new(),
        zombie_child_members: Vec::new(),
        post_reap_group: decision::GroupState::EmptyObserved,
        stdout_lines: Vec::new(),
        stderr_lines: Vec::new(),
    };

    for tier in [
        ExecutionTier::ChatOnlyStrict,
        ExecutionTier::EngineeringPersonalP1,
        ExecutionTier::EngineeringPersonalSplitP2A,
    ] {
        let ev = evaluate_mac_stop_verdict(tier, &base_report);
        assert!(!ev.complete_tree_proven);
        assert_eq!(ev.verdict, MacStopVerdict::PgrpConfirmedResidualsUnknown);
    }

    let mut with_residual = base_report.clone();
    with_residual
        .zombie_pgrp_members
        .push(super::containment::ResidualMember {
            identity: super::containment::PinnedIdentity {
                pid: 556,
                ppid: 555,
                pgid: 555,
                uid: 501,
                start: (11, 22),
            },
            source: super::containment::ResidualSource::Pgrp,
        });
    let res_ev = evaluate_mac_stop_verdict(ExecutionTier::EngineeringPersonalSplitP2A, &with_residual);
    assert!(!res_ev.complete_tree_proven);
    assert_eq!(res_ev.verdict, MacStopVerdict::KnownResidualDetected);
    assert_eq!(res_ev.residual_count, 1);

    let mut forced = base_report.clone();
    forced.forced = true;
    let forced_ev = evaluate_mac_stop_verdict(ExecutionTier::EngineeringPersonalP1, &forced);
    assert!(!forced_ev.complete_tree_proven);
    assert_eq!(forced_ev.verdict, MacStopVerdict::ExitUncertainQuarantined);

    // Official gate stays completely closed.
    assert!(!Profile::Official.helpers_cleared());
    assert!(Profile::Official.approved_package().is_err());
    assert!(Profile::Official
        .command(Path::new("/usr/bin/true"), Path::new("/private/tmp"))
        .is_err());

    let intent = decision::decide_close(&decision::CloseEvidence {
        official: true,
        helpers_cleared: Profile::Official.helpers_cleared(),
        child_live: true,
        exit_confirmed: true,
        identity_ok: true,
        identity_recheck_ok: true,
        anomaly: false,
        forced: false,
        drained: true,
        group: decision::GroupState::EmptyObserved,
        root: decision::RootStatus::ExitedZero,
    });
    assert_eq!(intent.target, decision::LeaseTarget::Quarantined);
    assert_eq!(intent.reason, decision::CloseReason::HelperScopeUnconfirmed);
    assert_eq!(intent.descendants, decision::DescendantState::Unknown);

    // Disposable SQLite crash/recovery verification (no real ledger, no real codex).
    let dir = TempArchDir::new("ledger-recovery");
    let install = dir.path().join("package");
    fs::create_dir_all(install.join("bin"))?;
    let dummy_bin = compile_c_peer(dir.path(), "dummy_codex_src", "int main(void) { return 0; }\n");
    let pkg_bin = install.join("bin/codex");
    fs::copy(&dummy_bin, &pkg_bin)?;
    fs::set_permissions(&pkg_bin, fs::Permissions::from_mode(0o755))?;
    fs::write(install.join("peer.mjs"), "// synthetic\n")?;

    let (_, pin, _audit) = trust::inspect(&install)?;
    let old_boot = "aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa";
    let new_boot = "bbbbbbbb-bbbb-4bbb-abbb-bbbbbbbbbbbb";
    let (gen, scope_sha) = {
        let ledger = retry_would_block(|| Ledger::open(dir.path()))?;
        let home = home::ExclusiveHome::prepare(dir.path(), None)?;
        let scope = h1_probe::build_scope(dir.path(), &home)?;
        ledger.db.execute(
            "INSERT OR REPLACE INTO approval(id,pin,approved_at,approver) VALUES(1,?,unixepoch(),'arch-eval-test')",
            [&pin],
        )?;
        let gen = ledger.begin(old_boot, &pin, &scope)?;
        ledger.db.execute(
            "UPDATE runtime SET lease='HELD' WHERE generation=?1",
            [gen],
        )?;
        (gen, sha256_hex(scope.as_bytes()))
    };

    // Reopening simulates crash while HELD -> HOST_LOST quarantine.
    let ledger_sha_after_crash = {
        let ledger = retry_would_block(|| Ledger::open(dir.path()))?;
        let (lease, reason): (String, Option<String>) = ledger.db.query_row(
            "SELECT lease, reason FROM runtime WHERE generation=?1",
            [gen],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        assert_eq!(lease, "QUARANTINED");
        assert_eq!(reason.as_deref(), Some("HOST_LOST"));
        drop(ledger);
        sha256_hex(&fs::read(dir.path().join("chat-only/lease.sqlite3"))?)
    };

    let req = recovery::RecoveryRequest {
        base: dir.path().to_path_buf(),
        expected_generation: gen,
        expected_scope_sha256: scope_sha,
        expected_ledger_sha256: ledger_sha_after_crash,
    };
    assert!(
        retry_would_block(|| recovery::recover_for_test(&req, old_boot, &pin)).is_err(),
        "same boot UUID must be rejected"
    );
    let outcome = retry_would_block(|| recovery::recover_for_test(&req, new_boot, &pin))?;
    assert_eq!(outcome.outcome, "recovered");
    assert_eq!(outcome.lease_after, "RECOVERED_BY_VERIFIED_REBOOT");
    Ok(())
}

#[test]
fn r2_arch_module_respects_cfg_test_and_frozen_boundary_invariants() {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let mod_rs = fs::read_to_string(manifest_dir.join("src/native/chat/mod.rs"))
        .expect("read mod.rs");
    let arch_rs = fs::read_to_string(manifest_dir.join("src/native/chat/arch_eval.rs"))
        .expect("read arch_eval.rs");

    assert!(mod_rs.contains("#[cfg(test)] mod containment;"));
    assert!(mod_rs.contains("#[cfg(test)] mod arch_eval;"));

    let code_lines: String = arch_rs
        .lines()
        .filter(|l| !l.trim_start().starts_with("//"))
        .collect::<Vec<_>>()
        .join("\n");
    for forbidden in [
        concat!("Completeness", "Established"),
        concat!("Observation", "Kind"),
        concat!("/Library/", "Application Support/Libravion/providers/codex"),
        concat!("--h1-", "probe"),
        concat!("--h2-", "auth"),
        concat!("--h3-", "approve"),
        concat!("--h3-", "account"),
    ] {
        assert!(
            !code_lines.contains(forbidden),
            "arch_eval.rs code must not reference forbidden token {forbidden}"
        );
    }
}

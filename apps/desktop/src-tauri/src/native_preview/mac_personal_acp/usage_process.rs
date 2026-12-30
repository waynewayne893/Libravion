//! Collect the one-shot usage command through the same Darwin process owner
//! as ACP. Never wait on a detached reader, accept partial output, or infer
//! that a successful root status means all group members have exited.
use super::*;
use crate::native::darwin_session::HonestStopVerdict;
use std::io::{self, ErrorKind};
use std::os::fd::AsRawFd;
use std::time::Instant;

const LIMIT: usize = 262_144;
const FAILED: &str = "Antigravity 额度查询失败或退出未确认，已阻止发送。";

pub(super) fn query(
    exe: &Path,
    home: &Path,
    cwd: &Path,
    allowed: impl Fn() -> bool,
) -> Result<Vec<u8>> {
    let env = [
        ("PATH".into(), "/usr/bin:/bin:/usr/sbin:/sbin".into()),
        (
            "HOME".into(),
            home.to_str().ok_or(QUOTA_IDENTITY)?.to_owned(),
        ),
        (
            "TMPDIR".into(),
            cwd.to_str().ok_or(QUOTA_IDENTITY)?.to_owned(),
        ),
        ("NO_COLOR".into(), "1".into()),
        ("NO_OPEN_BROWSER".into(), "1".into()),
    ];
    let (session, stdin, stdout, stderr) =
        ObserveOnlySession::spawn_guarded(exe, &["usage", "--json"], &env, cwd, |_| {
            // The child is still held behind the parent admission barrier.
            if !allowed() {
                return Err(QUOTA_IDENTITY.into());
            }
            Ok(())
        })
        .map_err(|_| FAILED)?;
    drop(stdin);
    collect(session, stdout, stderr, QUOTA_TIMEOUT)
}

fn nonblocking(pipe: &File) -> io::Result<()> {
    let fd = pipe.as_raw_fd();
    // SAFETY: the file owns a live descriptor throughout both calls.
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    if flags < 0 || unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn read_output(
    session: &mut ObserveOnlySession,
    mut stdout: File,
    mut stderr: File,
    deadline: Instant,
) -> Result<Vec<u8>> {
    nonblocking(&stdout)?;
    nonblocking(&stderr)?;
    let mut raw = Vec::new();
    let mut discarded = 0;
    let mut buf = [0u8; 16384];
    let mut eof = [false; 2];
    let mut exited = false;
    while Instant::now() < deadline {
        session.poll_kqueue();
        let mut read_any = false;
        for (i, pipe) in [&mut stdout, &mut stderr].into_iter().enumerate() {
            if eof[i] {
                continue;
            }
            match pipe.read(&mut buf) {
                Ok(0) => eof[i] = true,
                Ok(n) => {
                    read_any = true;
                    if i == 0 && raw.len() + n <= LIMIT {
                        raw.extend_from_slice(&buf[..n]);
                    } else if i == 1 && discarded + n <= LIMIT {
                        discarded += n;
                    } else {
                        return Err(FAILED.into());
                    }
                }
                Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::Interrupted) => {}
                Err(_) => return Err(FAILED.into()),
            }
        }
        if eof == [true, true] {
            return Ok(raw);
        }
        if !read_any {
            // Give pending bytes one more drain after observing root exit.
            // A descendant holding an open pipe must not stall shutdown.
            if exited {
                return Err(FAILED.into());
            }
            exited = session.running() == Some(false);
            std::thread::sleep(Duration::from_millis(8));
        }
    }
    Err(FAILED.into())
}

fn collect(
    mut session: ObserveOnlySession,
    stdout: File,
    stderr: File,
    timeout: Duration,
) -> Result<Vec<u8>> {
    let deadline = Instant::now() + timeout;
    let output = read_output(&mut session, stdout, stderr, deadline);
    let grace = if output.is_ok() {
        deadline.saturating_duration_since(Instant::now())
    } else {
        Duration::ZERO
    };
    let evidence = session.close_and_observe(grace, Duration::from_secs(2), output.is_ok());
    if evidence.forced
        || evidence.root != "WAIT:0"
        || !evidence.exit_confirmed
        || !evidence.pipes_drained
        || evidence.verdict != HonestStopVerdict::PgrpConfirmedResidualsUnknown
    {
        return Err(FAILED.into());
    }
    output.map_err(|_| FAILED.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(command: &str, timeout: Duration) -> Result<Vec<u8>> {
        let cwd = tempfile::tempdir_in("/private/tmp")?;
        let (session, stdin, stdout, stderr) = ObserveOnlySession::spawn_interactive(
            Path::new("/bin/sh"),
            &["-c", command],
            &[],
            cwd.path(),
        )?;
        drop(stdin);
        collect(session, stdout, stderr, timeout)
    }

    #[test]
    fn usage_output_requires_eof_a_zero_status_and_bounded_bytes() {
        let timeout = Duration::from_secs(3);
        assert_eq!(
            fixture("printf stderr >&2; printf '{}'", timeout).unwrap(),
            b"{}"
        );
        assert_eq!(
            fixture("/usr/bin/head -c 262144 /dev/zero", timeout)
                .unwrap()
                .len(),
            LIMIT
        );
        for command in [
            "printf '{}'; exit 2",
            "/usr/bin/head -c 262145 /dev/zero",
            "printf '{}'; /usr/bin/head -c 262145 /dev/zero >&2",
        ] {
            assert!(fixture(command, timeout).is_err());
        }
    }

    #[test]
    fn usage_does_not_credit_a_timed_out_root_or_a_residual_with_closed_pipes() {
        let start = Instant::now();
        let timeout = Duration::from_millis(300);
        assert!(fixture("printf '{}'; exec /bin/sleep 8", timeout).is_err());
        assert!(fixture(
            "printf '{}'; /bin/sleep 8 >/dev/null 2>&1 & exit 0",
            timeout
        )
        .is_err());
        assert!(fixture("printf '{}'; /bin/sleep 8 & exit 0", timeout).is_err());
        assert!(start.elapsed() < Duration::from_secs(7));
    }

    #[test]
    fn usage_guard_aborts_before_exec_when_the_original_grant_is_lost() {
        let tmp = tempfile::tempdir_in("/private/tmp").unwrap();
        let mutating = tmp.path().join("fixture");
        std::fs::write(&mutating, "#!/bin/sh\ntouch should-not-run\n").unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&mutating, std::fs::Permissions::from_mode(0o700)).unwrap();
        let reached = std::cell::Cell::new(false);
        assert!(query(&mutating, tmp.path(), tmp.path(), || {
            reached.set(true);
            false
        })
        .is_err());
        assert!(reached.get());
        assert!(!tmp.path().join("should-not-run").exists());
    }
}

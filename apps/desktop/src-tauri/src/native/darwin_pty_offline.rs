//! Process-free transport checks for the frozen Mac terminal. No process
//! creation, shell, RPC, approvals or registration in the release binary.
//! A PTY hangup proves only endpoint closure, not process termination.
use super::darwin_pty::AttachedPty;
use crate::{
    engineering::{Job, TerminalInput},
    Result,
};
use std::{
    fs::File,
    io::{self, Read, Write},
    os::fd::{AsRawFd, FromRawFd},
    ptr,
};

struct Pair {
    port: AttachedPty,
    peer: File,
    job: Job,
}

fn ok(code: libc::c_int) -> io::Result<libc::c_int> {
    if code < 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(code)
    }
}

fn size(cols: u16, rows: u16) -> libc::winsize {
    libc::winsize {
        ws_col: cols,
        ws_row: rows,
        ws_xpixel: 0,
        ws_ypixel: 0,
    }
}

fn endpoints() -> io::Result<(File, File)> {
    let (mut a, mut b) = (-1, -1);
    // SAFETY: openpty fills exactly two descriptors. No pathname is
    // requested. The owned files close both on any later error.
    ok(unsafe {
        libc::openpty(
            &mut a,
            &mut b,
            ptr::null_mut(),
            ptr::null_mut(),
            &mut size(80, 24),
        )
    })?;
    let (master, peer) = unsafe { (File::from_raw_fd(a), File::from_raw_fd(b)) };
    for file in [&master, &peer] {
        let fd = file.as_raw_fd();
        // SAFETY: these operations take an integer or no third argument.
        unsafe {
            ok(libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC))?;
            let flags = ok(libc::fcntl(fd, libc::F_GETFL))?;
            ok(libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK))?;
        }
    }
    let mut mode = std::mem::MaybeUninit::<libc::termios>::uninit();
    // SAFETY: tcgetattr initializes mode on success. Raw mode avoids echo
    // and maps the interrupt test to one byte, never an OS signal.
    unsafe {
        ok(libc::tcgetattr(b, mode.as_mut_ptr()))?;
        let mut mode = mode.assume_init();
        libc::cfmakeraw(&mut mode);
        ok(libc::tcsetattr(b, libc::TCSANOW, &mode))?;
    }
    Ok((master, peer))
}

fn take_bytes(file: &mut File, expected: &[u8]) -> Result<()> {
    // Keep every transfer bounded, even when a peer disappears.
    let mut received = Vec::new();
    for _ in 0..32 {
        let mut poll = libc::pollfd {
            fd: file.as_raw_fd(),
            events: libc::POLLIN,
            revents: 0,
        };
        if ok(unsafe { libc::poll(&mut poll, 1, 500) })? == 0 {
            return Err("idle peer".into());
        }
        let mut chunk = [0; 41];
        let n = file.read(&mut chunk)?;
        if n == 0 {
            return Err("peer closed".into());
        }
        received.extend_from_slice(&chunk[..n]);
        if received.len() >= expected.len() {
            break;
        }
    }
    assert_eq!(received, expected);
    Ok(())
}

impl Pair {
    fn new(owner: &str) -> Result<Self> {
        assert!(
            crate::engineering::admit().is_err(),
            "Mac engineering gate must stay closed"
        );
        let (master, peer) = endpoints()?;
        let job = Job::new(1, 2, owner.into(), "/synthetic/not-opened".into());
        let port = AttachedPty::attach(master, job.clone())?;
        Ok(Self { port, peer, job })
    }

    fn deliver(&mut self, owner: &str) -> Result<()> {
        self.port.deliver(owner)
    }

    fn wait_output(&mut self, expected: &str) -> Result<()> {
        for _ in 0..32 {
            let mut poll = libc::pollfd {
                fd: self.port.descriptor(),
                events: libc::POLLIN,
                revents: 0,
            };
            if ok(unsafe { libc::poll(&mut poll, 1, 250) })? == 0 {
                break;
            }
            self.port.read_ready()?;
            if self.job.snapshot()?["terminal"] == expected {
                return Ok(());
            }
        }
        Err("missing terminal output".into())
    }

    fn dimensions(&self) -> Result<(u16, u16)> {
        let mut dims = size(0, 0);
        ok(unsafe { libc::ioctl(self.peer.as_raw_fd(), libc::TIOCGWINSZ, &mut dims) })?;
        Ok((dims.ws_col, dims.ws_row))
    }
}

#[test]
fn mac_pty_transport_preserves_split_utf8_and_exact_owner() -> Result<()> {
    let mut pair = Pair::new("offline-a")?;
    for fd in [pair.port.descriptor(), pair.peer.as_raw_fd()] {
        assert_eq!(
            unsafe { libc::fcntl(fd, libc::F_GETFD) } & libc::FD_CLOEXEC,
            libc::FD_CLOEXEC
        );
    }
    assert!(pair
        .job
        .input("offline-b", TerminalInput::Interrupt)
        .is_err());
    assert!(pair
        .job
        .input(
            "offline-a",
            TerminalInput::Line {
                text: "unexpected\rline".into()
            }
        )
        .is_err());
    assert!(pair
        .job
        .input(
            "offline-a",
            TerminalInput::Line {
                text: "界".repeat(700)
            }
        )
        .is_err());
    let line = "合成输入·甲".repeat(9);
    pair.job
        .input("offline-a", TerminalInput::Line { text: line.clone() })?;
    assert!(pair
        .job
        .input("offline-a", TerminalInput::Interrupt)
        .is_err());
    assert!(pair.deliver("offline-b").is_err());
    pair.deliver("offline-a")?;
    take_bytes(&mut pair.peer, format!("{line}\n").as_bytes())?;
    assert!(pair.deliver("offline-a").is_err());
    let reply = "分段回复·乙".repeat(7);
    let bytes = reply.as_bytes();
    pair.peer.write_all(&bytes[..1])?;
    pair.wait_output("")?;
    pair.peer.write_all(&bytes[1..])?;
    pair.wait_output(&reply)?;
    pair.job.input("offline-a", TerminalInput::Interrupt)?;
    pair.deliver("offline-a")?;
    take_bytes(&mut pair.peer, &[3])?;
    Ok(())
}

#[test]
fn mac_pty_resize_is_bounded_and_two_pairs_never_share_input() -> Result<()> {
    let mut a = Pair::new("a")?;
    let mut b = Pair::new("b")?;
    assert_eq!(a.dimensions()?, (80, 24));
    for (cols, rows) in [(39, 10), (40, 9), (241, 20), (80, 91)] {
        assert!(a
            .job
            .input("a", TerminalInput::Resize { cols, rows })
            .is_err());
    }
    for (cols, rows) in [(40, 10), (240, 90), (96, 37)] {
        a.job.input("a", TerminalInput::Resize { cols, rows })?;
        a.deliver("a")?;
        assert_eq!(a.dimensions()?, (cols, rows));
        assert_eq!(b.dimensions()?, (80, 24));
    }
    a.job.input(
        "a",
        TerminalInput::Line {
            text: "first".into(),
        },
    )?;
    a.deliver("a")?;
    take_bytes(&mut a.peer, b"first\n")?;
    assert_eq!(
        b.peer.read(&mut [0; 8]).unwrap_err().kind(),
        io::ErrorKind::WouldBlock
    );
    Ok(())
}

#[test]
fn mac_pty_stop_discards_pending_input_and_hangup_is_not_exit_proof() -> Result<()> {
    let mut pair = Pair::new("a")?;
    let job = pair.job.clone();
    job.input(
        "a",
        TerminalInput::Line {
            text: "unsent".into(),
        },
    )?;
    assert!(job.stop("b").is_err());
    job.stop("a")?;
    assert!(job.lock()?.input.is_none());
    assert!(pair.deliver("a").is_err());
    assert!(job.input("a", TerminalInput::Interrupt).is_err());
    assert_eq!(
        pair.peer.read(&mut [0; 8]).unwrap_err().kind(),
        io::ErrorKind::WouldBlock
    );
    drop(pair.peer);
    let mut poll = libc::pollfd {
        fd: pair.port.descriptor(),
        events: libc::POLLIN,
        revents: 0,
    };
    assert_eq!(ok(unsafe { libc::poll(&mut poll, 1, 1000) })?, 1);
    assert_ne!(
        poll.revents & (libc::POLLHUP | libc::POLLERR | libc::POLLIN),
        0
    );
    assert_eq!(job.snapshot()?["stop"], "requested");
    assert!(pair.port.read_ready().is_err());
    assert_eq!(job.snapshot()?["stop"], "requested");
    assert_eq!(job.snapshot()?["phase"], "unknown");
    assert!(job.input("a", TerminalInput::Interrupt).is_err());
    assert!(job.stop("a").is_err());
    Ok(())
}
#[test]
fn mac_pty_cannot_rebind_or_deliver_to_a_moved_session() -> Result<()> {
    let mut pair = Pair::new("owned")?;
    let other = endpoints()?.0;
    assert!(AttachedPty::attach(other, pair.job.clone()).is_err());
    pair.job.input("owned", TerminalInput::Interrupt)?;
    pair.job.lock()?.session = 3;
    assert!(pair.deliver("owned").is_err());
    pair.peer.write_all(b"foreign bytes")?;
    assert!(pair.port.read_ready().is_err());
    assert_eq!(pair.job.snapshot()?["terminal"], "");
    assert_eq!(
        pair.peer.read(&mut [0; 8]).unwrap_err().kind(),
        io::ErrorKind::WouldBlock
    );
    Ok(())
}

#[test]
fn mac_pty_detach_never_replays_pending_input_or_erases_a_proven_result() -> Result<()> {
    let pair = Pair::new("detached")?;
    pair.job.input("detached", TerminalInput::Interrupt)?;
    drop(pair.port);
    assert!(pair.job.lock()?.input.is_none());
    assert_eq!(pair.job.snapshot()?["phase"], "unknown");
    let finished = Pair::new("finished")?;
    finished.job.finish("completed", None, "confirmed")?;
    drop(finished.port);
    assert_eq!(finished.job.snapshot()?["phase"], "completed");
    Ok(())
}

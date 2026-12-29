//! The slave is private to a freshly created Darwin session. The parent
//! pins the still-blocked session leader before releasing it to exec. All
//! signaling is scoped to this unreaped child, never to a persisted PID.
use super::*;
use crate::native::darwin_session as darwin;
use std::{
    ffi::CStr,
    fs::File,
    io,
    os::fd::{AsRawFd, FromRawFd},
    ptr,
    time::{Duration, Instant},
};

pub(super) const SIZE: (u16, u16) = (90, 24);
const ARGV: &[&CStr] = &[c"/bin/bash", c"--noprofile", c"--norc", c"-i"];
const ENV: &[&CStr] = &[
    c"HOME=/var/empty",
    c"PATH=/usr/bin:/bin:/usr/sbin:/sbin",
    c"SHELL=/bin/bash",
    c"TERM=dumb",
    c"LC_ALL=en_US.UTF-8",
    c"HISTFILE=/dev/null",
    c"HISTSIZE=0",
    c"INPUTRC=/dev/null",
    c"PS1=Libravion$ ",
    c"PS2=> ",
];

pub(super) fn endpoints() -> Result<(File, File)> {
    let (mut a, mut b) = (-1, -1);
    let mut size = libc::winsize {
        ws_col: SIZE.0,
        ws_row: SIZE.1,
        ws_xpixel: 0,
        ws_ypixel: 0,
    };
    // SAFETY: the two returned descriptors are independently owned. We
    // don't ask openpty to derive a pathname or look up a caller's tty.
    if unsafe { libc::openpty(&mut a, &mut b, ptr::null_mut(), ptr::null_mut(), &mut size) } != 0 {
        return Err(io::Error::last_os_error().into());
    }
    let (master, slave) = unsafe { (File::from_raw_fd(a), File::from_raw_fd(b)) };
    for fd in [a, b] {
        if fd <= 2 || unsafe { libc::isatty(fd) } != 1 {
            return Err("端点无效".into());
        }
        darwin::set_cloexec(fd)?;
    }
    let flags = unsafe { libc::fcntl(a, libc::F_GETFL) };
    if flags < 0 || unsafe { libc::fcntl(a, libc::F_SETFL, flags | libc::O_NONBLOCK) } != 0 {
        return Err(io::Error::last_os_error().into());
    }
    Ok((master, slave))
}

fn channel() -> Result<(File, File)> {
    let [a, b] = darwin::make_cloexec_pipe()?;
    // SAFETY: ownership transfers exactly once on success.
    let pair = unsafe { (File::from_raw_fd(a), File::from_raw_fd(b)) };
    if a <= 2 || b <= 2 {
        return Err("缺少标准文件描述符".into());
    }
    Ok(pair)
}

fn descriptor_limit() -> Result<i32> {
    let mut limit = 0_i32;
    let mut len = std::mem::size_of::<i32>();
    // Use the kernel's per-process bound, not just the potentially lowered
    // soft limit or a fixed 256. Refuse a bound we can't safely walk.
    let rc = unsafe {
        libc::sysctlbyname(
            c"kern.maxfilesperproc".as_ptr(),
            (&mut limit as *mut i32).cast(),
            &mut len,
            ptr::null_mut(),
            0,
        )
    };
    if rc != 0 || len != std::mem::size_of::<i32>() || !(3..=1_048_576).contains(&limit) {
        return Err("无法核验文件描述符上限".into());
    }
    Ok(limit)
}

fn pointers(strings: &[&CStr]) -> Vec<*const libc::c_char> {
    strings
        .iter()
        .map(|v| v.as_ptr())
        .chain([ptr::null()])
        .collect()
}

struct Bootstrap {
    slave: i32,
    cwd: i32,
    ready: i32,
    release: i32,
    limit: i32,
    argv: *const *const libc::c_char,
    env: *const *const libc::c_char,
}

impl Bootstrap {
    // SAFETY: precomputed, NUL-terminated buffers and live fds from the
    // parent. After fork, no allocation, lock, Rust I/O, logging or Drop.
    unsafe fn child(&self) -> ! {
        unsafe {
            let mut mask = 0;
            if libc::sigemptyset(&mut mask) != 0
                || libc::sigprocmask(libc::SIG_SETMASK, &mask, ptr::null_mut()) != 0
                || libc::signal(libc::SIGPIPE, libc::SIG_DFL) == libc::SIG_ERR
                || libc::signal(libc::SIGHUP, libc::SIG_DFL) == libc::SIG_ERR
                || libc::signal(libc::SIGINT, libc::SIG_DFL) == libc::SIG_ERR
                || libc::fchdir(self.cwd) != 0
                || libc::setsid() < 0
                || libc::ioctl(self.slave, libc::TIOCSCTTY as libc::c_ulong, 0) != 0
                || libc::tcsetpgrp(self.slave, libc::getpid()) != 0
            {
                libc::_exit(120);
            }
            libc::umask(0o077);
            for fd in 0..=2 {
                if libc::dup2(self.slave, fd) != fd {
                    libc::_exit(121);
                }
            }
            for fd in 3..self.limit {
                if fd != self.ready && fd != self.release {
                    libc::close(fd);
                }
            }
            let mut byte = b'R';
            if libc::write(self.ready, (&byte as *const u8).cast(), 1) != 1
                || libc::read(self.release, (&mut byte as *mut u8).cast(), 1) != 1
                || byte != b'G'
            {
                libc::_exit(122);
            }
            libc::close(self.release);
            libc::close(self.ready);
            libc::execve(*self.argv, self.argv, self.env);
            libc::_exit(127);
        }
    }
}

pub(super) struct Child {
    pid: i32,
    pin: Option<darwin::PinnedIdentity>,
    reaped: bool,
    queue: Option<File>,
    telemetry: darwin::ProcTelemetry,
}

impl Child {
    pub fn start(_permit: Permit, dir: &Directory, slave: File) -> Result<Self> {
        let (read_ready, ready) = channel()?;
        let (release, send_release) = channel()?;
        let argv = pointers(ARGV);
        let env = pointers(ENV);
        let setup = Bootstrap {
            slave: slave.as_raw_fd(),
            cwd: dir.file.as_raw_fd(),
            ready: ready.as_raw_fd(),
            release: release.as_raw_fd(),
            limit: descriptor_limit()?,
            argv: argv.as_ptr(),
            env: env.as_ptr(),
        };
        if setup.cwd <= 2 || !dir.valid() || ARGV[0].to_bytes() != policy::SHELL.as_bytes() {
            return Err("终端目录已改变".into());
        }
        // SAFETY: the child runs only the isolated setup above. It can
        // reach execve only after the parent's live identity checks.
        let pid = unsafe { libc::fork() };
        if pid < 0 {
            return Err(io::Error::last_os_error().into());
        }
        if pid == 0 {
            unsafe { setup.child() }
        }
        let mut child = Self {
            pid,
            pin: None,
            reaped: false,
            queue: None,
            telemetry: Default::default(),
        };
        drop((slave, ready, release));
        let mut poll = libc::pollfd {
            fd: read_ready.as_raw_fd(),
            events: libc::POLLIN,
            revents: 0,
        };
        if unsafe { libc::poll(&mut poll, 1, 2500) } != 1
            || poll.revents & libc::POLLIN == 0
            || darwin::read_byte_exact(poll.fd)? != b'R'
        {
            return Err("终端准备未完成".into());
        }
        let pin = darwin::read_bsd_info(pid)?;
        if pid <= 1
            || pin.pid != pid
            || pin.ppid != std::process::id() as i32
            || pin.start == (0, 0)
            || pin.pgid != pid
            || pin.uid != unsafe { libc::geteuid() }
            || unsafe { libc::getsid(pid) } != pid
            || !dir.valid()
        {
            return Err("终端进程身份未确认".into());
        }
        child.pin = Some(pin);
        // Subscribe before release. NOTE_FORK records a fork, but cannot
        // track a detached Darwin descendant to its final exit.
        let queue = darwin::register_proc_kqueue(pid)?;
        child.queue = Some(unsafe { File::from_raw_fd(queue) });
        darwin::set_cloexec(queue)?;
        // The directory and the SQLite reservation are still held by the
        // caller. A disconnected peer cannot request a second release.
        darwin::write_byte_all(send_release.as_raw_fd(), b'G')?;
        let until = Instant::now() + Duration::from_secs(2);
        loop {
            child.drain();
            if child.telemetry.kqueue_error.is_some()
                || child.telemetry.exit_event_seen
                || Instant::now() >= until
            {
                return Err("终端启动未确认".into());
            }
            if child.telemetry.initial_exec_observed {
                child.telemetry.initial_exec_acknowledged = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        Ok(child)
    }

    fn drain(&mut self) {
        if let Some(queue) = &self.queue {
            darwin::drain_proc_kqueue(queue.as_raw_fd(), self.pid, &mut self.telemetry);
        }
    }

    fn exited(&self) -> Result<bool> {
        let mut info = darwin::SigInfo::default();
        // SAFETY: Darwin waitid with WNOWAIT keeps the process unreaped;
        // therefore its PID cannot be reassigned during the final stop.
        let rc = unsafe {
            darwin::waitid(
                darwin::P_PID,
                self.pid as u32,
                &mut info,
                darwin::WEXITED | darwin::WNOHANG | darwin::WNOWAIT,
            )
        };
        if rc != 0 {
            return Err(io::Error::last_os_error().into());
        }
        Ok(info.si_pid == self.pid && info.si_code != 0)
    }

    fn kill(&self) {
        if self.reaped || self.pid <= 1 {
            return;
        }
        if let Some(pin) = &self.pin {
            if unsafe { libc::getsid(self.pid) } == self.pid {
                let _ = darwin::reverify_and_kill_pgrp(pin);
            }
        } else if matches!(self.exited(), Ok(false)) {
            // No release was issued. Only our own blocked child is eligible.
            unsafe {
                libc::kill(self.pid, libc::SIGKILL);
            }
        }
    }

    fn finish(&mut self, run: &Run) -> Observation {
        // Closing the controlling terminal first gives the shell and its
        // foreground job a hangup. Escalate only against the pinned group.
        let start = Instant::now();
        while start.elapsed() < Duration::from_millis(650) && matches!(self.exited(), Ok(false)) {
            std::thread::sleep(Duration::from_millis(15));
        }
        self.kill();
        loop {
            self.drain();
            if self.telemetry.fork_observed {
                run.fork_seen.store(true, Ordering::Release);
            }
            if matches!(self.exited(), Ok(true)) {
                if let Some(pin) = &self.pin {
                    let (members, children) = darwin::zombie_pin_and_scan(pin, &mut self.telemetry);
                    if !members.is_empty() || !children.is_empty() {
                        run.residual_seen.store(true, Ordering::Release);
                    }
                }
            }
            match darwin::wait_for_pid(self.pid, libc::WNOHANG) {
                Ok(Some(status)) => {
                    self.reaped = true;
                    return Observation::from_wait(status, darwin::probe_pgrp_empty(self.pid));
                }
                Ok(None) if start.elapsed() < Duration::from_secs(3) => {
                    std::thread::sleep(Duration::from_millis(15));
                }
                _ => return Observation::default(),
            }
        }
    }

    pub fn supervise(mut self, run: &Run, core: &Core) -> Observation {
        let mut checked = Instant::now();
        let mut poll = libc::pollfd {
            fd: run.descriptor(),
            events: libc::POLLIN,
            revents: 0,
        };
        while poll.fd >= 0 && !run.stop.load(Ordering::Acquire) {
            self.drain();
            if self.telemetry.kqueue_error.is_some() {
                break;
            }
            if self.telemetry.fork_observed {
                run.fork_seen.store(true, Ordering::Release);
            }
            if checked.elapsed() > Duration::from_millis(500) {
                checked = Instant::now();
                if !run.root.valid() || policy::restriction(core).is_some() {
                    break;
                }
            }
            let n = unsafe { libc::poll(&mut poll, 1, 60) };
            if n < 0 && io::Error::last_os_error().kind() == io::ErrorKind::Interrupted {
                continue;
            }
            if n < 0 || (n > 0 && run.read().is_err()) || !matches!(self.exited(), Ok(false)) {
                break;
            }
        }
        run.stop.store(true, Ordering::Release);
        // Drain only a bounded tail. A long-lived descendant must not starve stop.
        for _ in 0..32 {
            if !matches!(run.read(), Ok(1..)) {
                break;
            }
        }
        run.detach();
        self.finish(run)
    }
}

impl Drop for Child {
    fn drop(&mut self) {
        if !self.reaped {
            self.kill();
            // A slow or uninterruptible child must not strand the UI or
            // become a zombie. The durable lease remains unresolved.
            let pid = self.pid;
            let _ = std::thread::Builder::new()
                .name("pty-wait".into())
                .spawn(move || {
                    let _ = darwin::wait_for_pid(pid, 0);
                });
        }
    }
}

#[cfg(test)]
#[test]
fn shell_arguments_and_environment_are_fixed_without_login_or_user_startup_files() {
    let args: Vec<_> = ARGV.iter().map(|s| s.to_str().unwrap()).collect();
    assert_eq!(args, ["/bin/bash", "--noprofile", "--norc", "-i"]);
    let env: Vec<_> = ENV.iter().map(|s| s.to_str().unwrap()).collect();
    assert_eq!(
        env,
        [
            "HOME=/var/empty",
            "PATH=/usr/bin:/bin:/usr/sbin:/sbin",
            "SHELL=/bin/bash",
            "TERM=dumb",
            "LC_ALL=en_US.UTF-8",
            "HISTFILE=/dev/null",
            "HISTSIZE=0",
            "INPUTRC=/dev/null",
            "PS1=Libravion$ ",
            "PS2=> "
        ]
    );
    assert_eq!(pointers(ENV).last(), Some(&std::ptr::null()));
    assert_eq!(pointers(ARGV).last(), Some(&std::ptr::null()));
}

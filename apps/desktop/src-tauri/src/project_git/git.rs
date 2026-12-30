//! Apple Git runs only in an owner-private, disposable repository. It never
//! sees a user repository path, its config, include chain, hooks, helpers,
//! alternate object stores, fsmonitor, or a writable path in the real tree.
use super::{Fault, Local};
use std::{
    fs::{self, File},
    io::{self, Read, Seek, Write},
    os::{
        fd::AsRawFd,
        unix::fs::{MetadataExt, PermissionsExt},
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use tempfile::TempDir;

pub(super) const GIT: &str = "/Library/Developer/CommandLineTools/usr/bin/git";
pub(super) const OUTPUT: usize = 4 * 1024 * 1024;

fn trusted_git() -> Local<()> {
    // Use Apple's system-owned CLT binary directly. /usr/bin/git can dispatch
    // to the selected developer directory or launch an installer.
    let git = Path::new(GIT);
    for p in git.ancestors() {
        let info = p.symlink_metadata().map_err(|_| Fault::Tools)?;
        if info.uid() != 0
            || info.mode() & 0o022 != 0
            || (if p == git {
                !info.is_file() || info.mode() & 0o111 == 0
            } else {
                !info.is_dir()
            })
        {
            return Err(Fault::Tools);
        }
    }
    Ok(())
}

pub(super) struct Scratch {
    pub base: TempDir,
    pub git: PathBuf,
    pub tree: PathBuf,
    deadline: Instant,
}

impl Scratch {
    pub fn new(head: Option<&str>) -> Local<Self> {
        trusted_git()?;
        let base = tempfile::Builder::new()
            .prefix("libravion-git-")
            .permissions(fs::Permissions::from_mode(0o700))
            .tempdir_in("/private/tmp")?;
        let git = base.path().join("metadata");
        let tree = base.path().join("checkout");
        fs::create_dir(&tree)?;
        fs::create_dir_all(git.join("refs/heads"))?;
        fs::create_dir_all(git.join("objects/pack"))?;
        fs::create_dir(git.join("info"))?;
        fs::create_dir(base.path().join("empty"))?;
        fs::write(
            git.join("HEAD"),
            format!("{}\n", head.unwrap_or("ref: refs/heads/unborn")),
        )?;
        // No text conversions or repository-supplied drivers. Report the raw
        // tracked bytes, conservatively dirty if a filter would be needed.
        fs::write(
            git.join("info/attributes"),
            "* !filter !diff !merge !ident !text !eol !working-tree-encoding !crlf\n",
        )?;
        Ok(Self {
            base,
            git,
            tree,
            deadline: Instant::now() + Duration::from_secs(16),
        })
    }

    pub fn check_time(&self) -> Local<()> {
        if Instant::now() >= self.deadline {
            return Err(Fault::Limit);
        }
        Ok(())
    }

    pub fn run(&self, args: &[&str], max: usize) -> Local<Vec<u8>> {
        self.command(args, None, max, false)
    }

    pub fn command(
        &self,
        args: &[&str],
        input: Option<&[u8]>,
        max: usize,
        source_index: bool,
    ) -> Local<Vec<u8>> {
        self.check_time()?;
        let mut cmd = Command::new(GIT);
        let empty = self.base.path().join("empty");
        cmd.env_clear()
            .current_dir(&self.tree)
            .env("LC_ALL", "C")
            .env("HOME", &empty)
            .env("XDG_CONFIG_HOME", &empty)
            .env("PATH", &empty)
            .env("GIT_EXEC_PATH", &empty)
            .env("TMPDIR", self.base.path())
            .env("GIT_DIR", &self.git)
            .env("GIT_WORK_TREE", &self.tree)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_ATTR_NOSYSTEM", "1")
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("GIT_ALLOW_PROTOCOL", "")
            .env("GIT_PROTOCOL_FROM_USER", "0")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_NO_LAZY_FETCH", "1")
            .env("GIT_NO_REPLACE_OBJECTS", "1")
            .env("GIT_LITERAL_PATHSPECS", "1")
            .args([
                "--no-pager",
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "core.fsmonitor=false",
                "-c",
                "credential.helper=",
                "-c",
                "protocol.allow=never",
                "-c",
                "gc.auto=0",
                "-c",
                "maintenance.auto=false",
                "-c",
                "core.untrackedCache=false",
                "-c",
                "core.autocrlf=false",
                "-c",
                "core.filemode=true",
                "-c",
                "core.quotePath=false",
                "-c",
                "core.protectHFS=true",
            ])
            .args(args)
            .stderr(Stdio::null())
            .stdout(Stdio::piped())
            .stdin(Stdio::null());
        // check-ignore rejects the literal pathspec bit. Its only input is
        // validated, colon-free NUL-delimited relative names on stdin.
        if args.first() == Some(&"check-ignore") {
            cmd.env_remove("GIT_LITERAL_PATHSPECS");
        }
        if source_index {
            cmd.env("GIT_INDEX_FILE", self.git.join("source-index"));
        }
        if let Some(data) = input {
            let mut f = tempfile::tempfile_in(self.base.path())?;
            f.write_all(data)?;
            f.rewind()?;
            cmd.stdin(f);
        }
        let mut child = cmd.spawn().map_err(|_| Fault::Tools)?;
        let mut out = Vec::new();
        let result = (|| {
            let mut pipe = child.stdout.take().ok_or(Fault::Tools)?;
            let fd = pipe.as_raw_fd();
            if unsafe { libc::fcntl(fd, libc::F_SETFL, libc::O_NONBLOCK) } < 0 {
                return Err(Fault::Tools);
            }
            let mut buf = [0; 32768];
            loop {
                self.check_time()?;
                match pipe.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) if out.len() + n <= max => out.extend_from_slice(&buf[..n]),
                    Ok(_) => return Err(Fault::Limit),
                    Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                    Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                        let mut poll = libc::pollfd {
                            fd,
                            events: libc::POLLIN,
                            revents: 0,
                        };
                        unsafe {
                            libc::poll(&mut poll, 1, 50);
                        }
                    }
                    Err(_) => return Err(Fault::Tools),
                }
            }
            loop {
                self.check_time()?;
                if let Some(status) = child.try_wait()? {
                    return if status.success()
                        || ((args.starts_with(&["diff", "--no-index"])
                            || args.first() == Some(&"check-ignore"))
                            && status.code() == Some(1))
                    {
                        Ok(out)
                    } else {
                        Err(Fault::Layout)
                    };
                }
                std::thread::sleep(Duration::from_millis(2));
            }
        })();
        if result.is_err() {
            let _ = child.kill();
            let _ = child.wait();
        }
        result
    }
}

// No hard links into the live object database. A scratch copy cannot be
// replaced by a later rename, edited through a user path or escape via xattrs.
pub(super) fn copy_file(file: &File, path: &Path, budget: &mut u64, executable: bool) -> Local<()> {
    let before = file.metadata()?;
    let len = before.len();
    *budget = budget.checked_sub(len).ok_or(Fault::Limit)?;
    let mut target = File::create_new(path)?;
    if io::copy(&mut file.take(len + 1), &mut target)? != len {
        return Err(Fault::Stale);
    }
    if executable {
        target.set_permissions(fs::Permissions::from_mode(0o700))?;
    }
    let after = file.metadata()?;
    if after.nlink() != 1
        || len != after.len()
        || (before.ctime(), before.ctime_nsec()) != (after.ctime(), after.ctime_nsec())
    {
        return Err(Fault::Stale);
    }
    Ok(())
}

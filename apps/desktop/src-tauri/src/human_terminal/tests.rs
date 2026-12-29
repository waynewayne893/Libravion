//! Only disposable workspaces and unowned PTY pairs. No Command, fork,
//! interactive shell, terminal launch, Provider discovery or network I/O.
use super::*;
use crate::native::darwin_pty::Key;
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    os::{
        fd::AsRawFd,
        unix::fs::{symlink, PermissionsExt},
    },
    path::PathBuf,
};
pub(super) struct Fixture {
    _temp: tempfile::TempDir,
    pub file: PathBuf,
    pub db: Store,
    pub bound: i64,
    root: PathBuf,
    data: PathBuf,
}

impl Fixture {
    pub fn new() -> Result<Self> {
        let temp = tempfile::tempdir()?;
        let folder = temp.path().canonicalize()?;
        let root = folder.join("sample");
        let data = folder.join("private");
        fs::create_dir(&root)?;
        fs::create_dir(&data)?;
        let file = data.join("test.sqlite");
        let mut db = Store::open(&file)?;
        if !db.0.table_exists(None, "human_terminal_runs")? {
            db.0.execute_batch(include_str!("../human_terminal_v13.sql"))?;
        }
        db.edit(crate::store::Edit::Project {
            name: "synthetic".into(),
        })?;
        let bound = db
            .bind_project_folder(1, root.to_str().unwrap())?
            .bound_at_ms;
        Ok(Self {
            _temp: temp,
            file,
            db,
            bound,
            root,
            data,
        })
    }

    fn directory(&self) -> Result<Directory> {
        Directory::open(&self.db, 1, Some(self.bound), &self.data)
    }

    fn pair(&self) -> Result<(Run, File)> {
        let root = self.directory()?;
        let (master, peer) = process::endpoints()?;
        let fd = peer.as_raw_fd();
        let mut mode = std::mem::MaybeUninit::<libc::termios>::uninit();
        // Raw mode ensures Ctrl+C is data only. The endpoints never have
        // a child, controlling process, command interpreter or user input.
        unsafe {
            assert_eq!(libc::tcgetattr(fd, mode.as_mut_ptr()), 0);
            let mut mode = mode.assume_init();
            libc::cfmakeraw(&mut mode);
            assert_eq!(libc::tcsetattr(fd, libc::TCSANOW, &mode), 0);
            let flags = libc::fcntl(fd, libc::F_GETFL);
            assert!(flags >= 0);
            assert_eq!(libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK), 0);
        }
        let ticket = Ticket::synthetic(&self.db, 1, self.bound)?;
        Ok((Run::new(ticket, root, master)?, peer))
    }

    fn core(self) -> Result<(tempfile::TempDir, Core)> {
        let data = crate::app_data::AppData {
            data_root: self.data.clone(),
            workspace_dir: self.data.join("workspace-v1"),
            webview_data_dir: self.data.join("empty"),
            legacy_imported: false,
        };
        fs::create_dir(&data.workspace_dir)?;
        let updates = crate::updates::Service::load(&data, "1.0.0")?;
        let registry = crate::native::Registry {
            codex: None,
            connection: None,
            catalog_epoch: 0,
            mac_pin: None,
            mac_generation: 0,
        };
        Ok((
            self._temp,
            Core {
                control: Default::default(),
                db: Mutex::new(self.db),
                registry: Arc::new(Mutex::new(registry)),
                cwd: data.workspace_dir.join("runtime"),
                data_root: self.data,
                updates,
            },
        ))
    }
}

fn readable(fd: i32) {
    let mut poll = libc::pollfd {
        fd,
        events: libc::POLLIN,
        revents: 0,
    };
    assert_eq!(unsafe { libc::poll(&mut poll, 1, 1000) }, 1);
}

fn take(peer: &mut File, bytes: &[u8]) -> Result<()> {
    readable(peer.as_raw_fd());
    let mut out = [0; 128];
    let n = peer.read(&mut out)?;
    assert_eq!(&out[..n], bytes);
    Ok(())
}

fn emit(run: &Run, peer: &mut File, bytes: &[u8]) -> Result<()> {
    for chunk in bytes.chunks(1024) {
        peer.write_all(chunk)?;
        let mut left = chunk.len();
        while left > 0 {
            readable(run.descriptor());
            let read = run.read()?;
            assert!(read > 0 && read <= left);
            left -= read;
        }
    }
    Ok(())
}

#[test]
fn paired_endpoint_checks_order_single_delivery_resize_controls_and_stop() -> Result<()> {
    let f = Fixture::new()?;
    let (run, mut peer) = f.pair()?;
    for fd in [run.descriptor(), peer.as_raw_fd()] {
        assert_ne!(
            unsafe { libc::fcntl(fd, libc::F_GETFD) } & libc::FD_CLOEXEC,
            0
        );
    }
    run.send(
        1,
        Input::Line {
            text: "合成".into(),
        },
    )?;
    take(&mut peer, "合成\n".as_bytes())?;
    assert!(run.send(1, Input::Interrupt {}).is_err());
    assert!(run.send(3, Input::Interrupt {}).is_err());
    assert_eq!(
        peer.read(&mut [0; 8]).unwrap_err().kind(),
        io::ErrorKind::WouldBlock
    );
    for (serial, event, expected) in [
        (2, Input::Interrupt {}, 3),
        (3, Input::Key { key: Key::Eof }, 4),
        (
            4,
            Input::Key {
                key: Key::Backspace,
            },
            127,
        ),
        (
            5,
            Input::Key {
                key: Key::ClearLine,
            },
            21,
        ),
    ] {
        run.send(serial, event)?;
        take(&mut peer, &[expected])?;
    }
    run.send(
        6,
        Input::Resize {
            cols: 111,
            rows: 28,
        },
    )?;
    let mut size = libc::winsize {
        ws_col: 0,
        ws_row: 0,
        ws_xpixel: 0,
        ws_ypixel: 0,
    };
    assert_eq!(
        unsafe { libc::ioctl(peer.as_raw_fd(), libc::TIOCGWINSZ, &mut size) },
        0
    );
    assert_eq!((size.ws_col, size.ws_row), (111, 28));
    run.cancel();
    assert!(!run.accepts(7));
    assert!(run.send(7, Input::Interrupt {}).is_err());
    assert_eq!(
        peer.read(&mut [0; 8]).unwrap_err().kind(),
        io::ErrorKind::WouldBlock
    );
    assert_eq!(run.view(None, Observation::default())?["phase"], "stopping");
    run.detach();
    assert!(unresolved(&f.db, None)?);
    Ok(())
}

#[test]
fn split_text_controls_escape_payloads_and_secret_suffixes_remain_private() -> Result<()> {
    let f = Fixture::new()?;
    let (run, mut peer) = f.pair()?;
    let frame = |cursor| run.view(cursor, Observation::default());
    let data = "测试\x1b[31m🙂\x1b[0m\x1b]52;c;hidden\x1b\\\u{202e}行\r\n".as_bytes();
    for byte in data {
        emit(&run, &mut peer, &[*byte])?;
    }
    let view = frame(None)?;
    assert_eq!(view["text"], "测试🙂行\n");
    let prior = Cursor {
        request: run.ticket.request.clone(),
        revision: view["revision"].as_u64().unwrap(),
    };
    assert_eq!(frame(Some(&prior))?["text"], Value::Null);
    emit(&run, &mut peer, b"api_key=partial")?;
    assert!(!frame(Some(&prior))?["text"]
        .as_str()
        .unwrap()
        .contains("partial"));
    emit(&run, &mut peer, b"-synthetic\nvisible\n")?;
    let masked = frame(None)?;
    let masked = masked["text"].as_str().unwrap();
    assert!(!masked.contains("partial") && !masked.contains("synthetic"));
    assert!(masked.contains("visible"));
    emit(&run, &mut peer, &vec![b'x'; 135_000])?;
    emit(&run, &mut peer, b"secret-suffix\ntail\n")?;
    let current = frame(None)?;
    let current = current["text"].as_str().unwrap();
    assert!(!current.contains("secret-suffix"));
    assert!(current.contains("已省略") && current.ends_with("tail\n"));
    assert!(current.len() <= 131_072);
    assert_eq!(frame(None)?["phase"], "running");
    Ok(())
}

#[test]
fn directory_drift_ownership_and_project_selection_are_rechecked() -> Result<()> {
    let mut f = Fixture::new()?;
    let root = f.directory()?;
    assert!(Directory::open(&f.db, 1, Some(f.bound + 1), &f.data).is_err());
    assert!(Directory::open(&f.db, 1, Some(f.bound), &f.root).is_err());
    fs::set_permissions(&f.root, fs::Permissions::from_mode(0o777))?;
    assert!(!root.valid());
    fs::set_permissions(&f.root, fs::Permissions::from_mode(0o700))?;
    f.db.edit(crate::store::Edit::Project {
        name: "other".into(),
    })?;
    assert!(root.recheck(&f.db, &f.data).is_err());
    f.db.edit(crate::store::Edit::Select {
        project: Some(1),
        session: None,
    })?;
    let (run, mut peer) = f.pair()?;
    let moved = f.root.with_file_name("moved");
    fs::rename(&f.root, &moved)?;
    symlink(&moved, &f.root)?;
    assert!(root.recheck(&f.db, &f.data).is_err());
    assert!(run.send(1, Input::Interrupt {}).is_err());
    assert_eq!(
        peer.read(&mut [0; 8]).unwrap_err().kind(),
        io::ErrorKind::WouldBlock
    );
    fs::remove_file(&f.root)?;
    fs::create_dir(&f.root)?;
    assert!(f.directory().is_err());
    Ok(())
}

#[test]
fn unsupported_arguments_and_multiline_or_hidden_input_are_denied() {
    for candidate in [
        json!({"op":"open","bound":1,"cwd":"/other"}),
        json!({"op":"open","bound":1,"command":"anything"}),
        json!({"op":"open","bound":1,"approved":true}),
        json!({"op":"open","bound":1,"env":{}}),
        json!({"op":"recover","request":"a","boot":"arbitrary"}),
        json!({"op":"input","request":"a","serial":1,"input":{"kind":"key","key":"enter"}}),
        json!({"op":"input","request":"a","serial":1,"input":{"kind":"interrupt","bytes":[27]}}),
    ] {
        assert!(serde_json::from_value::<Action>(candidate).is_err());
    }
    for text in [
        "a\nb",
        "a\rb",
        "x\t",
        "a\x1b[1m",
        "a\u{202e}",
        "a\u{2068}b",
        "a\u{200b}",
        "a\0",
        "token=sample-data",
    ] {
        assert!(Input::Line { text: text.into() }.confirmation().is_err());
    }
    assert!(Input::Line {
        text: "测".repeat(683)
    }
    .confirmation()
    .is_err());
    assert!(Input::Line {
        text: "测".repeat(682)
    }
    .confirmation()
    .unwrap()
    .is_some());
    assert!(Input::Key { key: Key::Eof }
        .confirmation()
        .unwrap()
        .is_some());
    for (cols, rows) in [(39, 10), (40, 9), (241, 80), (60, 91)] {
        assert!(Input::Resize { cols, rows }.confirmation().is_err());
    }
}

#[test]
fn close_rechecks_the_ledger_after_a_short_ui_write_but_refuses_sustained_contention() -> Result<()> {
    let (_temporary, core) = Fixture::new()?.core()?;
    let host = Host::default();

    // Holding the guard on this thread simulates a blocked writer. A close
    // must never wait forever, assume an empty ledger or latch admission.
    let blocked = core.db.lock().unwrap();
    assert!(!host.begin_close(&core));
    assert!(!host.closing.load(Ordering::Acquire));
    drop(blocked);

    // Simulate a selection commit finishing just after the exit event.
    std::thread::scope(|scope| {
        let db = &core.db;
        let (started, busy) = std::sync::mpsc::sync_channel(0);
        scope.spawn(move || {
            let _write = db.lock().unwrap();
            started.send(()).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(8));
        });
        busy.recv().unwrap();
        assert!(host.begin_close(&core));
        assert!(host.closing.load(Ordering::Acquire));
    });
    host.resume();
    let opening = host.admission.lock().unwrap();
    assert!(!host.begin_close(&core));
    assert!(!host.closing.load(Ordering::Acquire));
    drop(opening);
    Ok(())
}

#[test]
fn release_gate_is_closed_status_never_autostarts_and_live_close_is_refused() -> Result<()> {
    let f = Fixture::new()?;
    let (run, peer) = f.pair()?;
    let id = run.ticket.request.clone();
    let host = Host::default();
    let (_temporary, core) = f.core()?;
    assert!(policy::require(&core).is_err());
    assert!(engineering::admit().is_err());
    assert!(update_blocker(&core).is_some());
    let orphan = host.status(&core, 1, None)?;
    assert_eq!(orphan["phase"], "unknown");
    assert_eq!(orphan["canRecover"], false);
    assert!(host.run()?.is_none());
    assert!(host.owner(1, &id).is_err());
    let guard = core.updates.begin_agent_operation()?;
    assert!(core.updates.acquire_update_hold().is_err());
    *host.current.lock().unwrap() = Some(Arc::new(run));
    assert!(host.owner(2, &id).is_err());
    assert!(host.owner(1, &"f".repeat(32)).is_err());
    let run = host.owner(1, &id)?;
    assert!(!host.begin_close(&core));
    assert!(!host.closing.load(Ordering::Acquire));
    assert_eq!(host.status(&core, 1, None)?["phase"], "running");
    drop(peer);
    readable(run.descriptor());
    assert!(run.read().is_err());
    assert!(update_blocker(&core).is_some());
    run.detach();
    run.finished.store(true, Ordering::Release);
    drop(guard);
    assert!(update_blocker(&core).is_some());
    assert_eq!(host.status(&core, 1, None)?["phase"], "unknown");
    assert!(host.owner(1, &id).is_err());
    Ok(())
}

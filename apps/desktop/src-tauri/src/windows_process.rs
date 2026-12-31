//! Windows process-tree control for the 0.3.0 host.
//!
//! Reuses the existing Job Object in `process_host`. Stop operates on the
//! owned job handle and never reopens a persisted PID.
//!
//! Mainline wiring: `main.rs` already declares this module on Windows.
//! Call `spawn_in_job` / `stop_tree` from shared process launch sites when
//! integrating; native Codex already uses `ProcessTree` directly.

#![allow(dead_code)]

use crate::process_host::ProcessTree;
use std::{
    io,
    process::{Child, Command},
    thread,
    time::{Duration, Instant},
};

pub(crate) use crate::process_host::Identity;

const STOP_WAIT: Duration = Duration::from_secs(3);
const POLL: Duration = Duration::from_millis(10);

/// Spawn a child already assigned to a Job Object. Production callers must
/// pass the same integrity gate used by the native Codex host.
pub(crate) fn spawn_in_job(
    cmd: &mut Command,
    allow: impl FnOnce(&Identity, &Identity) -> bool,
) -> io::Result<(Child, ProcessTree)> {
    ProcessTree::spawn(cmd, allow)
}

/// Confirm the Job Object is empty. A query failure is not treated as exit.
pub(crate) fn tree_empty(tree: &ProcessTree) -> io::Result<bool> {
    Ok(tree.active()? == 0)
}

/// Terminate the owned Job Object and wait until accounting reports zero
/// active processes. Does not look up or signal a stored PID.
pub(crate) fn stop_tree(child: &mut Child, tree: &ProcessTree) -> io::Result<()> {
    if tree.active()? > 0 {
        tree.terminate()?;
    }
    let deadline = Instant::now() + STOP_WAIT;
    loop {
        let empty = tree.active()? == 0;
        let exited = child.try_wait()?.is_some();
        if empty && exited {
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err(io::Error::other(
                "Windows Job Object 未能在时限内确认进程树退出",
            ));
        }
        thread::sleep(POLL);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        io::{BufRead, BufReader},
        process::Stdio,
    };

    fn isolated_dir(label: &str) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!(
            "Libravion 隔离 数据 {label} {}",
            std::process::id()
        ));
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn node() -> std::path::PathBuf {
        std::env::split_paths(&std::env::var_os("PATH").unwrap())
            .map(|dir| dir.join("node.exe"))
            .find(|path| path.is_file())
            .expect("node.exe on PATH")
    }

    #[test]
    fn job_object_stop_clears_descendants_under_spaced_chinese_cwd() {
        let cwd = isolated_dir("进程树");
        let mut cmd = Command::new(node());
        cmd.current_dir(&cwd).args([
            "-e",
            r#"let p=require('child_process').spawn(process.execPath,['-e','console.log(process.pid);setInterval(()=>{},1000)'],{detached:true,stdio:['ignore','inherit','ignore']});p.unref()"#,
        ]);
        cmd.stdout(Stdio::piped());
        let (mut child, tree) = spawn_in_job(&mut cmd, |_, _| true).unwrap();
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap())
            .read_line(&mut line)
            .unwrap();
        let descendant: u32 = line.trim().parse().unwrap();
        assert!(descendant > 0);
        assert!(child.wait().unwrap().success());
        assert_eq!(tree.active().unwrap(), 1);
        assert!(!tree_empty(&tree).unwrap());
        stop_tree(&mut child, &tree).unwrap();
        assert!(tree_empty(&tree).unwrap());
        let _ = fs::remove_dir_all(cwd);
    }

    #[test]
    fn missing_job_accounting_is_not_treated_as_exit() {
        let cwd = isolated_dir("记账失败");
        let mut cmd = Command::new(node());
        cmd.current_dir(&cwd)
            .args(["-e", "setInterval(()=>{},1000)"]);
        let (mut child, mut tree) = spawn_in_job(&mut cmd, |_, _| true).unwrap();
        tree.unavailable = true;
        assert!(tree_empty(&tree).is_err());
        assert!(stop_tree(&mut child, &tree).is_err());
        tree.unavailable = false;
        stop_tree(&mut child, &tree).unwrap();
        let _ = fs::remove_dir_all(cwd);
    }
}

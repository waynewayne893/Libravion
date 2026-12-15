use super::*;
use std::{
    fs,
    path::Path,
    process::Command,
    sync::{Arc, Mutex},
};
type Log = Arc<Mutex<Vec<Value>>>;
struct Fixture {
    base: PathBuf,
    scope: Scope,
    grant: Grant,
    rpc: Value,
    events: Events,
    log: Log,
}
fn human() -> Actor {
    Actor::Human("fixture-reviewer".into())
}
impl Fixture {
    fn new() -> Result<Self> {
        let base = std::env::temp_dir().join(format!(
            "m3-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        fs::create_dir(&base)?;
        let root = base.join("worktree");
        fs::create_dir_all(root.join("src/private"))?;
        fs::create_dir(base.join("outside"))?;
        fs::write(base.join("outside/note"), b"outside")?;
        fs::write(root.join("src/note"), b"fixture")?;
        fs::write(root.join("src/private/note"), b"private")?;
        let workspace = Workspace {
            root_id: workspace_guard::directory_id(&root)?,
            repository: "fixture/repo".into(),
            worktree: "isolated-1".into(),
            sha: "a".repeat(40),
            root: root.clone(),
            cwd: root.clone(),
            allow: vec!["src".into()],
            deny: vec!["src/private".into()],
        };
        let scope = Scope {
            request: "req".into(),
            runtime: "rt".into(),
            session: 1,
            thread: "th".into(),
            turn: "turn".into(),
            workspace,
            action: Action::Read,
            profile: Profile::EngineeringReadOnly,
            environment: "offline-fixture".into(),
            target: "src/note".into(),
        };
        let grant = Grant {
            reference: "human-record".into(),
            issuer: human(),
            scope: scope.clone(),
            issued: 1,
            expires: 50000,
        };
        let rpc = json!({"method":PERMISSIONS,"id":17,"params":{"threadId":"th","turnId":"turn","itemId":"item",
        "startedAtMs":2,"cwd":root,"environmentId":null,"reason":null,"permissions":{"network":null,"fileSystem":{"read":[root.join("src/note")],"write":null}}}});
        let log = Log::default();
        let sink = log.clone();
        let mut events = Events::new("rt".into(), move |v| sink.lock().unwrap().push(v));
        events.scope(1, "req");
        events.thread = Some("th".into());
        events.turn = Some("turn".into());
        Ok(Self {
            base,
            scope,
            grant,
            rpc,
            events,
            log,
        })
    }
    fn request(&mut self, g: &mut Guard) -> Result<Pending> {
        g.request("human-record", &self.scope, &self.rpc, 2, &mut self.events)
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        // Never traverse a reparse point. Only remove this test's named files.
        let root = self.base.join("worktree");
        for link in ["junction", "symlink"] {
            let _ = fs::remove_dir(root.join("src").join(link));
        }
        for file in ["src/note", "src/private/note", "src/hard"] {
            let _ = fs::remove_file(root.join(file));
        }
        let _ = fs::remove_file(self.base.join("outside/note"));
        for dir in [
            root.join("src/private"),
            root.join("src"),
            root,
            self.base.join("outside"),
            self.base.clone(),
        ] {
            let _ = fs::remove_dir(dir);
        }
    }
}
#[test]
fn only_matching_unexpired_human_can_read() -> Result<()> {
    let mut f = Fixture::new()?;
    for mode in [
        "allow",
        "cancel",
        "deny",
        "expired",
        "revoke",
        "agent",
        "substitute",
        "timeout",
    ] {
        let mut g = Guard::default();
        g.issue(f.grant.clone(), 1)?;
        let pending = f.request(&mut g)?;
        assert!(f.request(&mut g).is_err());
        let mut d = ApprovalDecision {
            request: pending.request.clone(),
            actor: human(),
            decision: Decision::Allow,
            at: 3,
        };
        match mode {
            "agent" => d.actor = Actor::Agent,
            "cancel" => d.decision = Decision::Cancel,
            "deny" => d.decision = Decision::Deny,
            "substitute" => d.request.rpc = json!(18),
            "revoke" => g.revoke("human-record"),
            _ => {}
        }
        let now = match mode {
            "timeout" => 30002,
            "expired" => 50000,
            _ => 4,
        };
        let outcome = g.resolve(pending, Some(d), now, &mut f.events)?;
        assert_eq!(outcome.scope, f.scope);
        assert_eq!(outcome.response["id"], 17);
        assert_eq!(outcome.response["result"]["scope"], "turn");
        if mode == "allow" {
            assert_eq!(outcome.bytes.unwrap(), b"fixture");
        } else {
            assert_eq!(outcome.response["result"]["permissions"], json!({}));
            assert!(outcome.bytes.is_none());
        }
    }
    let log = f.log.lock().unwrap();
    assert_eq!(log.iter().filter(|e| e["kind"] == "file.read").count(), 1);
    assert!(log.iter().any(|e| e["kind"] == "evidence.linked"
        && e["data"]["sha256"]
            == "f16d05ec6b29248d2c61adb1e9263f78e4f7bace1b955014a2d17872cfe4064d"));
    assert!(log.iter().any(|e| e["data"]["decision"] == "expired"));
    assert!(log.iter().any(|e| e["data"]["decision"] == "cancelled"));
    Ok(())
}

#[test]
fn fail_closed_and_identity_binding() -> Result<()> {
    let mut f = Fixture::new()?;
    let mut g = Guard::default();
    assert!(f.request(&mut g).is_err());
    let mut fake = f.grant.clone();
    fake.issuer = Actor::Agent;
    assert!(g.issue(fake, 2).is_err());
    assert!(Guard::default().issue(f.grant.clone(), 50000).is_err());
    g.issue(f.grant.clone(), 2)?;
    for i in 0..14 {
        let mut s = f.scope.clone();
        match i {
            0 => s.session += 1,
            1 => s.runtime.push('x'),
            2 => s.request.push('x'),
            3 => s.thread.push('x'),
            4 => s.turn.push('x'),
            5 => s.target = "src/private/note".into(),
            6 => s.workspace.sha = "b".repeat(40),
            7 => s.workspace.repository.push('x'),
            8 => s.workspace.worktree.push('x'),
            9 => s.environment = "live".into(),
            10 => s.action = Action::Command,
            11 => s.action = Action::Write,
            12 => s.action = Action::Unknown,
            _ => s.profile = Profile::ControlledToolExecution,
        }
        assert!(g
            .request("human-record", &s, &f.rpc, 2, &mut f.events)
            .is_err())
    }
    for changed in [
        json!({"network":{"enabled":true}}),
        json!({"fileSystem":{"write":["."]}}),
    ] {
        let mut rpc = f.rpc.clone();
        rpc["params"]["permissions"] = changed;
        assert!(g
            .request("human-record", &f.scope, &rpc, 2, &mut f.events)
            .is_err())
    }
    let mut old = f.rpc.clone();
    old["params"]["startedAtMs"] = json!(0);
    assert!(g
        .request("human-record", &f.scope, &old, 2, &mut f.events)
        .is_err());
    let pending = f.request(&mut g)?;
    f.rpc["id"] = json!(99);
    assert!(f.request(&mut g).is_err());
    f.rpc["id"] = json!(100);
    f.rpc["params"]["itemId"] = json!("other-item");
    assert!(f.request(&mut g).is_err());
    assert!(g.resolve(pending, None, 1, &mut f.events).is_err());
    Ok(())
}
#[test]
fn path_escape_and_reparse_points() -> Result<()> {
    let f = Fixture::new()?;
    let w = &f.scope.workspace;
    for path in [
        r"src\..\..\outside\note",
        "src/PRIVATE/note",
        "src/note:stream",
        "src/.git/config",
        "other",
        r"C:\outside",
        r"\\server\share",
    ] {
        assert!(w.pin(Path::new(path)).is_err(), "{path}")
    }
    let outside = f.base.join("outside");
    let link = w.root.join("src/junction");
    let status = Command::new("node")
        .args([
            "-e",
            "require('fs').symlinkSync(process.argv[1],process.argv[2],'junction')",
        ])
        .arg(&outside)
        .arg(&link)
        .status()?;
    assert!(status.success());
    assert!(w.pin(Path::new("src/junction/note")).is_err());
    match std::os::windows::fs::symlink_dir(&outside, w.root.join("src/symlink")) {
        Ok(()) => {
            assert!(w.pin(Path::new("src/symlink/note")).is_err());
            println!("symlink rejected")
        }
        Err(e) if e.raw_os_error() == Some(1314) => println!("symlink creation unavailable 1314"),
        Err(e) => return Err(e.into()),
    }
    fs::hard_link(outside.join("note"), w.root.join("src/hard"))?;
    assert!(w.pin(Path::new("src/hard")).is_err());
    let mut foreign = w.clone();
    foreign.root_id = workspace_guard::directory_id(&outside)?;
    assert!(foreign.pin(Path::new("src/note")).is_err());
    let _held = w.pin(Path::new("src/note"))?;
    assert!(fs::rename(w.root.join("src/note"), w.root.join("src/swapped")).is_err());
    Ok(())
}

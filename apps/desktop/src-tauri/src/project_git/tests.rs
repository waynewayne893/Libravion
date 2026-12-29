//! Synthetic repositories only. Neither fixture construction nor the tests
//! inherit developer Git config, HOME, credentials, hooks, or transports.
use super::{
    context_reference,
    git::GIT,
    journal::{Journal, Phase, Scope, INTERRUPT},
    repository::Repository,
    shadow::Snapshot,
    worktree::{bind, publish, Plan},
    Decision, Fault, Request,
};
use crate::store::{Edit, Store};
use std::{
    fs::{self, File},
    os::unix::fs::{symlink, PermissionsExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use tempfile::TempDir;

fn fixture_git(root: &Path, args: &[&str]) -> String {
    let out = Command::new(GIT)
        .env_clear()
        .current_dir(root)
        .env("HOME", root.parent().unwrap())
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_ATTR_NOSYSTEM", "1")
        .env("GIT_ALLOW_PROTOCOL", "")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdin(Stdio::null())
        .args([
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "protocol.allow=never",
            "-c",
            "credential.helper=",
        ])
        .args(args)
        .output()
        .unwrap();
    assert!(out.status.success(), "{args:?} failed in scratch");
    String::from_utf8(out.stdout).unwrap().trim_end().to_owned()
}

struct Fixture {
    _base: TempDir,
    root: PathBuf,
    db: Store,
    bound: i64,
    sha: String,
}

pub(crate) fn test_repository() -> (TempDir, PathBuf) {
    let Fixture {
        _base, root, db, ..
    } = Fixture::new();
    drop(db);
    (_base, root)
}

impl Fixture {
    fn new() -> Self {
        let base = tempfile::Builder::new()
            .prefix("libravion-git-test-")
            .permissions(fs::Permissions::from_mode(0o700))
            .tempdir_in("/private/tmp")
            .unwrap();
        let root = base.path().join("合成 repo");
        fs::create_dir(&root).unwrap();
        fixture_git(&root, &["init", "--initial-branch=main", "--template="]);
        fs::create_dir(root.join("src")).unwrap();
        fs::write(root.join("src/初始 file.txt"), "original\n").unwrap();
        fs::write(root.join("README.md"), "offline\n").unwrap();
        fs::write(root.join(".gitignore"), "node_modules/\n.env\n").unwrap();
        fs::write(
            root.join(".gitattributes"),
            "*.txt filter=example diff=example\n",
        )
        .unwrap();
        fixture_git(
            &root,
            &[
                "add",
                "--",
                "src",
                ".gitattributes",
                ".gitignore",
                "README.md",
            ],
        );
        let tree = fixture_git(&root, &["write-tree"]);
        let author = "Fixture <offline@example.invalid> 1700000000 +0000";
        fs::write(
            base.path().join("fixture-object"),
            format!("tree {tree}\nauthor {author}\ncommitter {author}\n\nsynthetic tree\n"),
        )
        .unwrap();
        let sha = fixture_git(
            &root,
            &["hash-object", "-w", "-t", "commit", "../fixture-object"],
        );
        fs::write(root.join(".git/refs/heads/main"), format!("{sha}\n")).unwrap();
        let mut db = Store::open(&base.path().join("test.sqlite")).unwrap();
        db.edit(Edit::Project {
            name: "Synthetic".into(),
        })
        .unwrap();
        let bound = db
            .bind_project_folder(1, root.to_str().unwrap())
            .unwrap()
            .bound_at_ms;
        Self {
            _base: base,
            root,
            db,
            bound,
            sha,
        }
    }

    fn scope(&self) -> Scope<'_> {
        Scope {
            data: self._base.path(),
            project: 1,
            bound: self.bound,
        }
    }

    fn repo(&self) -> Repository {
        Repository::bound(&self.db, 1, Some(self.bound)).unwrap().1
    }
}

// Inject at a completed rename, drop the shadow and its handles, then reopen
// the database like a new desktop process. A counter alone cannot prove what
// made it to disk.
fn interrupted(at: Phase) -> Fixture {
    let f = Fixture::new();
    let repo = f.repo();
    let plan = Plan::create(&repo, "review").unwrap();
    let scan = Snapshot::capture(&repo).unwrap();
    INTERRUPT.set(Some(at));
    let result = publish(f.scope(), &repo, &scan, &plan);
    INTERRUPT.set(None);
    assert!(matches!(result, Err(Fault::Partial)), "{at:?}");
    drop(scan);
    drop(repo);
    let Fixture {
        _base,
        root,
        db,
        bound,
        sha,
    } = f;
    drop(db);
    let db = Store::open(&_base.path().join("test.sqlite")).unwrap();
    Fixture {
        _base,
        root,
        db,
        bound,
        sha,
    }
}

#[test]
fn project_git_reopens_each_interrupted_boundary_and_only_finishes_the_missing_moves() {
    use Phase::*;
    for (stop, expected) in [
        (Prepared, [false, false, false, false]),
        (Locked, [true, false, false, false]),
        (Branched, [false, true, false, false]),
        (CheckedOut, [false, true, true, false]),
        (Published, [false, true, true, true]),
    ] {
        let mut f = interrupted(stop);
        let repo = f.repo();
        let paths = [
            f.root.join(".git/refs/heads/review.lock"),
            f.root.join(".git/refs/heads/review"),
            f.root.with_file_name("合成 repo-review"),
            f.root.join(".git/worktrees/review"),
        ];
        let index = fs::read(f.root.join(".git/index")).unwrap();
        let facts = || paths.each_ref().map(|file| file.exists());
        assert_eq!(facts(), expected, "{stop:?}");
        let pending = Journal::load(f.scope(), &repo).unwrap().unwrap();
        let scan = Snapshot::capture(&repo).unwrap();
        let review = pending.review(f.scope(), &repo, Some(&scan)).unwrap();
        let view = serde_json::to_value(&review).unwrap();
        assert_eq!(review.phase, Some(stop), "{view}");
        assert!(review.can_finish, "{view}");
        assert_eq!(review.can_clear, matches!(stop, Prepared | Published));
        assert_eq!(view["branch"], "review");
        assert_eq!(view["commit"], f.sha);
        assert!(!view.to_string().contains("/private/"));
        for (key, present) in ["lock", "reference", "checkout", "registration"]
            .into_iter()
            .zip(expected)
        {
            assert_eq!(
                view[key],
                if present { "verified" } else { "missing" },
                "{stop:?}"
            );
        }
        // Neither inspection nor a cancelled native confirmation advances a move.
        let (_, detail, _) = pending
            .confirmation(&repo, &review, Decision::Finish)
            .unwrap();
        assert!(detail.contains("review") && detail.contains(&f.sha));
        let other = Plan::create(&repo, "unrelated").unwrap();
        assert!(matches!(
            publish(f.scope(), &repo, &scan, &other),
            Err(Fault::Partial)
        ));
        assert!(pending
            .check(f.scope(), &repo, &scan, &"f".repeat(64), Decision::Finish)
            .is_err());
        if !review.can_clear {
            assert!(pending
                .check(f.scope(), &repo, &scan, &review.snapshot, Decision::Clear)
                .is_err());
        }
        assert_eq!(facts(), expected);
        assert_eq!(f.repo().path, f.root);
        let confirmed = Snapshot::capture(&repo).unwrap();
        let verified = pending
            .check(
                f.scope(),
                &repo,
                &confirmed,
                &review.snapshot,
                Decision::Finish,
            )
            .unwrap();
        let next = pending.advance(&repo, verified.phase.unwrap()).unwrap();
        assert_eq!(facts(), [false, true, true, true]);
        assert_eq!(fixture_git(&next.path, &["rev-parse", "HEAD"]), f.sha);
        assert_eq!(fs::read(next.path.join("README.md")).unwrap(), b"offline\n");
        Snapshot::capture(&next).unwrap().report.writable().unwrap();
        bind(&mut f.db, 1, f.bound, &next).unwrap();
        // Crash after the SQL commit but before the receipt is retired.
        let (folder, bound) = Repository::bound(&f.db, 1, None).unwrap();
        let scope = Scope {
            bound: folder.bound_at_ms,
            ..f.scope()
        };
        let resumed = Journal::load(scope, &bound).unwrap().unwrap();
        let current = Snapshot::capture(&bound).unwrap();
        let reviewed = resumed.review(scope, &bound, Some(&current)).unwrap();
        assert!(!reviewed.can_finish && reviewed.can_clear);
        assert!(resumed
            .check(
                scope,
                &bound,
                &current,
                &reviewed.snapshot,
                Decision::Finish
            )
            .is_err());
        resumed
            .check(scope, &bound, &current, &reviewed.snapshot, Decision::Clear)
            .unwrap();
        resumed.retire(&bound, &current, true).unwrap();
        assert!(Journal::load(scope, &bound).unwrap().is_none());
        assert_eq!(facts(), [false, true, true, true]);
        assert_eq!(fs::read(f.root.join(".git/index")).unwrap(), index);
        assert!(fixture_git(&next.path, &["status", "--porcelain"]).is_empty());
    }
}

#[test]
fn project_git_recovery_rejects_substitutions_and_late_mutations_without_touching_artifacts() {
    use Phase::*;
    for (at, scenario) in [
        (Locked, "same-bytes-new-inode"),
        (Branched, "changed-reference"),
        (Branched, "foreign-folder"),
        (Branched, "changed-staging"),
        (CheckedOut, "changed-checkout"),
        (CheckedOut, "symlink"),
        (Published, "changed-registration"),
        (Locked, "dirty-source"),
        (Branched, "different-branch-same-commit"),
        (Branched, "missing-scratch"),
    ] {
        let f = interrupted(at);
        let repo = f.repo();
        let journal = Journal::load(f.scope(), &repo).unwrap().unwrap();
        let scan = Snapshot::capture(&repo).unwrap();
        let before = journal.review(f.scope(), &repo, Some(&scan)).unwrap();
        assert!(before.can_finish, "{scenario}");
        let root = &f.root;
        let branch = root.join(".git/refs/heads/review");
        let lock = branch.with_extension("lock");
        let checkout = root.with_file_name("合成 repo-review");
        let registration = root.join(".git/worktrees/review");
        let staging = fs::read_dir(f._base.path())
            .unwrap()
            .map(|row| row.unwrap().path())
            .find(|p| p.extension().is_some_and(|s| s == "pending"))
            .unwrap();
        let held = f._base.path().join("held");
        let observed = match scenario {
            "same-bytes-new-inode" => {
                fs::rename(&lock, &held).unwrap();
                fs::copy(&held, &lock).unwrap();
                lock
            }
            "changed-reference" => {
                fs::write(&branch, format!("{}\n", "1".repeat(40))).unwrap();
                branch
            }
            "foreign-folder" => {
                fs::create_dir(&checkout).unwrap();
                fs::write(checkout.join("mine"), "keep").unwrap();
                checkout.join("mine")
            }
            "changed-staging" => {
                let file = staging.join("new-admin/HEAD");
                fs::write(&file, "ref: refs/heads/main\n").unwrap();
                file
            }
            "missing-scratch" => {
                fs::rename(staging.join("new-admin"), &held).unwrap();
                held.join("HEAD")
            }
            "changed-checkout" => {
                let file = checkout.join("README.md");
                fs::write(&file, "edited!\n").unwrap();
                file
            }
            "symlink" => {
                fs::rename(&checkout, &held).unwrap();
                symlink(&held, &checkout).unwrap();
                held.join("README.md")
            }
            "changed-registration" => {
                let file = registration.join("locked");
                fs::write(&file, "human lock").unwrap();
                file
            }
            "different-branch-same-commit" => {
                let file = root.join(".git/HEAD");
                fs::write(root.join(".git/refs/heads/moved"), format!("{}\n", f.sha)).unwrap();
                fs::write(&file, "ref: refs/heads/moved\n").unwrap();
                file
            }
            "dirty-source" => {
                let file = root.join("README.md");
                fs::write(&file, "unsaved work").unwrap();
                file
            }
            _ => unreachable!(),
        };
        let bytes = fs::read(&observed).unwrap();
        let current = f.repo();
        let fresh = Snapshot::capture(&current).unwrap();
        let state = journal.review(f.scope(), &current, Some(&fresh)).unwrap();
        assert!(!state.can_finish && !state.can_clear, "{scenario}");
        for decision in [Decision::Finish, Decision::Clear] {
            for stamp in [&before.snapshot, &state.snapshot] {
                assert!(
                    journal
                        .check(f.scope(), &current, &fresh, stamp, decision)
                        .is_err(),
                    "{scenario}"
                );
            }
        }
        assert!(Journal::load(f.scope(), &current).unwrap().is_some());
        assert_eq!(fs::read(observed).unwrap(), bytes);
        assert_eq!(f.repo().path, f.root);
        assert_eq!(registration.exists(), at == Published);
    }
}

#[test]
fn project_git_recovery_requires_an_independent_decision_and_preserves_manually_resolved_files() {
    let f = interrupted(Phase::Locked);
    let repo = f.repo();
    let journal = Journal::load(f.scope(), &repo).unwrap().unwrap();
    let scan = Snapshot::capture(&repo).unwrap();
    let old = journal.review(f.scope(), &repo, Some(&scan)).unwrap();
    let another = Scope {
        project: 2,
        ..f.scope()
    };
    assert!(matches!(
        Journal::load(another, &repo),
        Err(Fault::RecoveryBlocked)
    ));
    let newer = Scope {
        bound: f.bound + 1,
        ..f.scope()
    };
    assert!(
        !journal
            .review(newer, &repo, Some(&scan))
            .unwrap()
            .can_finish
    );
    let moved = f._base.path().join("manually-retained");
    fs::rename(f.root.join(".git/refs/heads/review.lock"), &moved).unwrap();
    let current = f.repo();
    let scan = Snapshot::capture(&current).unwrap();
    let resolved = journal.review(f.scope(), &current, Some(&scan)).unwrap();
    assert!(!resolved.can_finish && resolved.can_clear);
    assert!(journal
        .check(f.scope(), &current, &scan, &old.snapshot, Decision::Clear)
        .is_err());
    assert!(journal
        .check(
            f.scope(),
            &current,
            &scan,
            &resolved.snapshot,
            Decision::Finish
        )
        .is_err());
    journal
        .check(
            f.scope(),
            &current,
            &scan,
            &resolved.snapshot,
            Decision::Clear,
        )
        .unwrap();
    let (_, body, _) = journal
        .confirmation(&current, &resolved, Decision::Clear)
        .unwrap();
    assert!(body.contains("保留"));
    journal.retire(&current, &scan, false).unwrap();
    assert!(Journal::load(f.scope(), &current).unwrap().is_none());
    let saved = fs::read_dir(f._base.path())
        .unwrap()
        .map(|row| row.unwrap().path())
        .find(|p| p.to_string_lossy().contains(".saved-"))
        .unwrap();
    assert_eq!(
        fs::read(saved.join("new-tree/README.md")).unwrap(),
        b"offline\n"
    );
    assert_eq!(fs::read_to_string(moved).unwrap(), format!("{}\n", f.sha));
    assert!(!f.root.join(".git/refs/heads/review").exists());
    assert_eq!(f.repo().path, f.root);
}

#[test]
fn project_git_recovery_rejects_a_corrupt_receipt_and_repeated_interruption() {
    let f = interrupted(Phase::Locked);
    let repo = f.repo();
    let pending = Journal::load(f.scope(), &repo).unwrap().unwrap();
    let scan = Snapshot::capture(&repo).unwrap();
    let original = pending.review(f.scope(), &repo, Some(&scan)).unwrap();
    let verified = pending
        .check(
            f.scope(),
            &repo,
            &scan,
            &original.snapshot,
            Decision::Finish,
        )
        .unwrap();
    INTERRUPT.set(Some(Phase::CheckedOut));
    let result = pending.advance(&repo, verified.phase.unwrap());
    INTERRUPT.set(None);
    assert!(matches!(result, Err(Fault::Partial)));
    let current = f.repo();
    let next = Snapshot::capture(&current).unwrap();
    assert!(pending
        .check(
            f.scope(),
            &current,
            &next,
            &original.snapshot,
            Decision::Finish
        )
        .is_err());
    let updated = pending.review(f.scope(), &current, Some(&next)).unwrap();
    assert_eq!(updated.phase, Some(Phase::CheckedOut));
    let receipt = fs::read_dir(f._base.path())
        .unwrap()
        .map(|row| row.unwrap().path())
        .find(|p| p.extension().is_some_and(|s| s == "pending"))
        .unwrap()
        .join("receipt.json");
    fs::write(&receipt, b"{}").unwrap();
    assert!(matches!(
        Journal::load(f.scope(), &current),
        Err(Fault::RecoveryBlocked)
    ));
    assert!(pending
        .check(
            f.scope(),
            &current,
            &next,
            &updated.snapshot,
            Decision::Finish
        )
        .is_err());
    assert_eq!(fs::read(receipt).unwrap(), b"{}");
    assert!(!f.root.join(".git/worktrees/review").exists());
    assert_eq!(
        fs::read(f.root.with_file_name("合成 repo-review").join("README.md")).unwrap(),
        b"offline\n"
    );
}

#[test]
fn project_git_actual_status_diff_and_context_are_bounded_and_do_not_mutate_the_live_index() {
    let _guard = super::TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let f = Fixture::new();
    fs::create_dir(f.root.join("node_modules")).unwrap();
    fs::write(f.root.join("node_modules/ignore.js"), "ignored").unwrap();
    fs::write(f.root.join(".env"), "SYNTHETIC_VALUE=never_copy").unwrap();
    let repo = f.repo();
    let clean = Snapshot::capture(&repo).unwrap();
    clean.report.writable().unwrap();
    assert_eq!(repo.head().commit.as_ref(), Some(&f.sha));
    fs::write(f.root.join("src/初始 file.txt"), "staged\n").unwrap();
    fixture_git(&f.root, &["add", "--", "src/初始 file.txt"]);
    fs::write(f.root.join("src/初始 file.txt"), "unstaged\n").unwrap();
    fs::write(f.root.join("-new file.txt"), "untracked text\n").unwrap();
    fs::remove_file(f.root.join("README.md")).unwrap();
    let index = fs::read(f.root.join(".git/index")).unwrap();
    let dirty = Snapshot::capture(&repo).unwrap();
    assert_eq!(dirty.report.writable(), Err(Fault::Dirty));
    assert_eq!(
        dirty.report.check(&clean.report.snapshot),
        Err(Fault::Stale)
    );
    assert_eq!(dirty.report.changes.len(), 3);
    for (i, item) in dirty.report.changes.iter().enumerate() {
        let patch = dirty.diff(&repo, i).unwrap();
        match item.status.as_str() {
            " D" => assert!(patch.contains("-offline")),
            "MM" => assert!(
                patch.contains("-original")
                    && patch.contains("+staged")
                    && patch.contains("+unstaged")
            ),
            "??" => assert!(patch.contains("+untracked text")),
            _ => panic!("unexpected synthetic change {:?}", item),
        }
    }
    assert_eq!(dirty.diff(&repo, 999), Err(Fault::Stale));
    let reference = context_reference(&f.db, 1).unwrap();
    assert_eq!(context_reference(&f.db, 1).unwrap(), reference);
    assert!(
        reference.contains(&f.sha) && reference.contains("main") && reference.contains("合成 repo")
    );
    assert!(
        reference.contains("[MM] src/初始 file.txt") && reference.contains("[??] -new file.txt")
    );
    assert!(
        !reference.contains("/private/")
            && !reference.contains("never_copy")
            && !reference.contains("unstaged")
    );
    assert_eq!(fs::read(f.root.join(".git/index")).unwrap(), index);
}

#[test]
fn project_git_creates_valid_new_branch_and_worktree_then_rebinds_without_touching_existing_checkout(
) {
    let mut f = Fixture::new();
    let repo = f.repo();
    let before = fs::read(f.root.join(".git/index")).unwrap();
    let plan = Plan::create(&repo, "review-1").unwrap();
    let (_, message, _) = plan.confirmation(&repo, 1).unwrap();
    assert!(message.contains("review-1") && message.contains(&f.sha));
    let status = Snapshot::capture(&repo).unwrap();
    let (next, journal) = publish(f.scope(), &repo, &status, &plan).unwrap();
    assert_eq!(fixture_git(&next.path, &["rev-parse", "HEAD"]), f.sha);
    assert_eq!(
        fixture_git(&next.path, &["branch", "--show-current"]),
        "review-1"
    );
    assert!(fixture_git(&next.path, &["status", "--porcelain"]).is_empty());
    assert!(
        fixture_git(&f.root, &["worktree", "list", "--porcelain"]).contains("refs/heads/review-1")
    );
    assert_eq!(fs::read(f.root.join(".git/index")).unwrap(), before);
    assert_eq!(fixture_git(&f.root, &["branch", "--show-current"]), "main");
    assert_eq!(Plan::create(&repo, "review-1"), Err(Fault::Collision));
    bind(&mut f.db, 1, f.bound, &next).unwrap();
    journal.retire(&repo, &status, true).unwrap();
    assert!(Journal::load(f.scope(), &next).unwrap().is_none());
    assert!(Repository::bound(&f.db, 1, Some(f.bound)).is_err());
    let (current, after) = Repository::bound(&f.db, 1, None).unwrap();
    assert!(current.bound_at_ms > f.bound);
    assert_eq!(after.path, next.path);
    Snapshot::capture(&after)
        .unwrap()
        .report
        .writable()
        .unwrap();
    let Plan::Switch(main) = Plan::switch(&after, 0).unwrap() else {
        panic!()
    };
    let back = after.target(&main).unwrap();
    assert_eq!(back.path, f.root);
    bind(&mut f.db, 1, current.bound_at_ms, &back).unwrap();
    assert_eq!(
        f.db.project_folder(1).unwrap().unwrap().canonical_path,
        f.root.to_str().unwrap()
    );
    assert_eq!(
        fs::read(next.path.join("src/初始 file.txt")).unwrap(),
        b"original\n"
    );
}

#[test]
fn project_git_status_handles_malicious_configuration_and_protects_sensitive_paths_and_diff_values()
{
    let f = Fixture::new();
    let trap = f.root.join(".git/never-execute");
    let marker = f.root.join("sentinel");
    fs::write(&trap, format!("#!/bin/sh\n: > '{}'\n", marker.display())).unwrap();
    fs::set_permissions(&trap, fs::Permissions::from_mode(0o700)).unwrap();
    let trap = trap.to_str().unwrap();
    fs::write(f.root.join(".git/config"), format!(
        "[include]\n path = /never/read/global\n[core]\n fsmonitor = {trap}\n hooksPath = {trap}\n worktree = /invalid\n[filter \"example\"]\n clean = {trap}\n smudge = {trap}\n[diff \"example\"]\n textconv = {trap}\n command = {trap}\n[credential]\n helper = !{trap}\n"
    )).unwrap();
    fs::write(f.root.join("auth.json"), "synthetic withheld").unwrap();
    fs::write(f.root.join("src/初始 file.txt"), "updated\n").unwrap();
    fs::write(f.root.join("notes.txt"), "password=synthetic-only\n").unwrap();
    let repo = f.repo();
    let scan = Snapshot::capture(&repo).unwrap();
    assert_eq!(scan.report.hidden, 1);
    let raw = serde_json::to_string(&scan.report).unwrap();
    assert!(!raw.contains("auth.json") && !raw.contains("synthetic") && !raw.contains(trap));
    assert_eq!(
        fs::metadata(scan.scratch.tree.join("auth.json"))
            .unwrap()
            .len(),
        0
    );
    assert_eq!(
        fs::metadata(scan.scratch.tree.join("notes.txt"))
            .unwrap()
            .len(),
        0
    );
    for (i, item) in scan.report.changes.iter().enumerate() {
        if item.path == "notes.txt" {
            assert_eq!(scan.diff(&repo, i), Err(Fault::Protected));
        } else {
            assert!(scan.diff(&repo, i).unwrap().contains("+updated"));
        }
    }
    assert!(!marker.exists());
}

#[test]
fn project_git_rejects_dirty_stale_and_colliding_worktree_requests() {
    let f = Fixture::new();
    let repo = f.repo();
    let plan = Plan::create(&repo, "task").unwrap();
    let first = Snapshot::capture(&repo).unwrap();
    fs::write(f.root.join("README.md"), "changed after approval\n").unwrap();
    assert!(matches!(
        publish(f.scope(), &repo, &first, &plan),
        Err(Fault::Stale)
    ));
    let changed = Snapshot::capture(&repo).unwrap();
    assert!(matches!(
        publish(f.scope(), &repo, &changed, &plan),
        Err(Fault::Dirty)
    ));
    assert!(!plan.path(&repo).exists() && !f.root.join(".git/refs/heads/task").exists());
    fs::create_dir(plan.path(&repo)).unwrap();
    fs::write(plan.path(&repo).join("mine"), "keep").unwrap();
    assert_eq!(Plan::create(&repo, "task"), Err(Fault::Collision));
    assert_eq!(fs::read(plan.path(&repo).join("mine")).unwrap(), b"keep");
    for bad in [
        "",
        "main",
        "-b",
        "a/b",
        "a.lock",
        "a..b",
        "../x",
        "x\n",
        "HEAD",
        ".hidden",
        "AUTH.json",
    ] {
        assert!(Plan::create(&repo, bad).is_err(), "{bad:?}");
    }
    fs::write(
        f.root.join(".git/packed-refs"),
        format!("{} refs/heads/packed\n", f.sha),
    )
    .unwrap();
    assert_eq!(Plan::create(&repo, "packed"), Err(Fault::Collision));
    fs::write(f.root.join(".git/index.lock"), "").unwrap();
    assert!(f.repo().operation);
}

#[test]
fn project_git_denies_link_traversal_stale_identity_unselected_projects_and_arbitrary_commands() {
    let _guard = super::TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut f = Fixture::new();
    let outside = f.root.parent().unwrap().join("outside");
    fs::write(&outside, "synthetic outside").unwrap();
    symlink(&outside, f.root.join("document.md")).unwrap();
    let repo = f.repo();
    let scan = Snapshot::capture(&repo).unwrap();
    assert!(scan.report.hidden > 0 && scan.report.changes.is_empty());
    assert_eq!(scan.report.writable(), Err(Fault::Dirty));
    fs::hard_link(&outside, f.root.join("alias.txt")).unwrap();
    assert!(Snapshot::capture(&repo).is_err());
    let linked = f.root.parent().unwrap().join("bad-link");
    fs::create_dir(&linked).unwrap();
    fs::write(
        linked.join(".git"),
        "gitdir: /unselected/path/.git/worktrees/bad\n",
    )
    .unwrap();
    assert!(Repository::open(&linked, File::open(&linked).unwrap()).is_err());
    fs::rename(&f.root, f.root.with_file_name("displaced")).unwrap();
    fs::create_dir(&f.root).unwrap();
    assert!(Repository::bound(&f.db, 1, Some(f.bound)).is_err());
    assert_eq!(
        crate::project_folder::read_binding(&f.db, 1)
            .unwrap()
            .unwrap()
            .git
            .unwrap()
            .state,
        "inaccessible"
    );
    f.db.edit(Edit::Project {
        name: "Other".into(),
    })
    .unwrap();
    assert!(context_reference(&f.db, 1).is_err());
    for invalid in [
        r#"{"boundAtMs":1,"action":{"op":"command","name":"fetch"}}"#,
        r#"{"boundAtMs":1,"action":{"op":"recover","decision":"delete","snapshot":"x"}}"#,
        r#"{"boundAtMs":1,"action":{"op":"recover","decision":"finish","snapshot":"x","branch":"injected"}}"#,
        r#"{"boundAtMs":1,"action":{"op":"recover","decision":"clear","snapshot":"x","confirmed":true}}"#,
        r#"{"boundAtMs":1,"action":{"op":"status","cwd":"/tmp"}}"#,
        r#"{"boundAtMs":1,"action":{"op":"diff","snapshot":"x","change":0,"path":"other"}}"#,
        r#"{"boundAtMs":1,"action":{"op":"create","branch":"task","snapshot":"x","confirmed":true}}"#,
    ] {
        assert!(serde_json::from_str::<Request>(invalid).is_err());
    }
}

#[test]
fn project_git_reads_packed_heads_and_protects_existing_refs_and_branch_locks() {
    let f = Fixture::new();
    let git = f.root.join(".git");
    fs::rename(
        git.join("refs/heads/main"),
        f.root.parent().unwrap().join("original-main"),
    )
    .unwrap();
    fs::write(git.join("packed-refs"), format!(
        "{0} refs/heads/main\n{0} refs/heads/topic/docs\n{0} refs/remotes/origin/never-list\n{0} refs/tags/v1\n", f.sha
    )).unwrap();
    fs::create_dir(git.join("refs/heads/topic")).unwrap();
    fs::write(git.join("refs/heads/topic/temp"), &f.sha).unwrap();
    let repo = f.repo();
    assert_eq!(repo.head().commit.as_ref(), Some(&f.sha));
    assert_eq!(
        repo.branches
            .iter()
            .map(|b| b.name.as_str())
            .collect::<Vec<_>>(),
        vec!["main", "topic/docs", "topic/temp"]
    );
    assert!(!repo.branches_partial);
    assert_eq!(Plan::create(&repo, "topic"), Err(Fault::Collision));
    let scan = Snapshot::capture(&repo).unwrap();
    scan.report.writable().unwrap();
    fs::write(git.join("refs/heads/main.lock"), &f.sha).unwrap();
    let locked = f.repo();
    assert!(locked.operation);
    assert_eq!(scan.revalidate(&locked), Err(Fault::Stale));
    assert_eq!(
        Snapshot::capture(&locked).unwrap().report.writable(),
        Err(Fault::Dirty)
    );
}

#[test]
fn project_git_existing_detached_sibling_requires_reciprocal_registration_and_safe_target() {
    let f = Fixture::new();
    let linked = f.root.with_file_name("review");
    fixture_git(
        &f.root,
        &[
            "worktree",
            "add",
            "--detach",
            linked.to_str().unwrap(),
            "HEAD",
        ],
    );
    let repo = f.repo();
    assert_eq!(repo.trees.len(), 2);
    let plan = Plan::switch(&repo, 1).unwrap();
    let Plan::Switch(tree) = &plan else { panic!() };
    assert_eq!(tree.head.branch, None);
    assert_eq!(tree.head.commit.as_ref(), Some(&f.sha));
    let target = repo.target(tree).unwrap();
    let old = Snapshot::capture(&target).unwrap();
    old.report.writable().unwrap();
    fs::write(linked.join("README.md"), "uncommitted changes").unwrap();
    assert_eq!(old.revalidate(&target), Err(Fault::Stale));
    assert_eq!(
        Snapshot::capture(&target).unwrap().report.writable(),
        Err(Fault::Dirty)
    );
    fs::write(
        linked.join(".git"),
        "gitdir: /unselected/.git/worktrees/review\n",
    )
    .unwrap();
    assert!(repo.target(tree).is_err());
    assert_eq!(
        fs::read(linked.join("README.md")).unwrap(),
        b"uncommitted changes"
    );
    fs::write(
        f.root.join(".git/worktrees/review/gitdir"),
        "/elsewhere/review/.git\n",
    )
    .unwrap();
    let partial = f.repo();
    assert!(partial.partial);
    assert_eq!(partial.trees.len(), 1);
    assert_eq!(
        Snapshot::capture(&partial).unwrap().report.writable(),
        Err(Fault::Dirty)
    );
}

#[test]
fn project_git_normalizes_dirty_index_flags_and_rejects_binary_oversize_or_private_diffs() {
    let f = Fixture::new();
    fixture_git(
        &f.root,
        &["update-index", "--assume-unchanged", "--", "README.md"],
    );
    fs::write(f.root.join("README.md"), "changed\n").unwrap();
    fs::write(f.root.join("binary.bin"), b"a\0b\n").unwrap();
    fs::write(f.root.join("oversize.md"), vec![b'x'; 96 * 1024 + 1]).unwrap();
    fs::write(f.root.join("key.txt"), "token\n=synthetic-marker\n").unwrap();
    fs::write(f.root.join(".env.example"), "EXAMPLE=sample\n").unwrap();
    let repo = f.repo();
    let scan = Snapshot::capture(&repo).unwrap();
    assert_eq!(scan.report.changes.len(), 5);
    for (i, item) in scan.report.changes.iter().enumerate() {
        match item.path.as_str() {
            "README.md" => assert!(scan.diff(&repo, i).unwrap().contains("+changed")),
            "binary.bin" | "key.txt" => assert_eq!(scan.diff(&repo, i), Err(Fault::Protected)),
            "oversize.md" => assert_eq!(scan.diff(&repo, i), Err(Fault::Limit)),
            ".env.example" => assert!(scan.diff(&repo, i).unwrap().contains("+EXAMPLE=sample")),
            _ => panic!("unexpected file"),
        }
    }
}

#[test]
fn project_git_unborn_and_truncated_worktrees_never_become_clean_creatable_snapshots() {
    let f = Fixture::new();
    let root = f.root.with_file_name("unborn");
    fs::create_dir(&root).unwrap();
    fixture_git(&root, &["init", "--initial-branch=main", "--template="]);
    let repo = Repository::open(&root, File::open(&root).unwrap()).unwrap();
    assert_eq!(repo.head().commit, None);
    assert_eq!(Plan::create(&repo, "review"), Err(Fault::Unborn));
    assert!(Snapshot::capture(&repo).unwrap().report.changes.is_empty());
    for i in 0..270 {
        fs::write(root.join(format!("file-{i}.txt")), "").unwrap();
    }
    let report = Snapshot::capture(&repo).unwrap().report;
    assert_eq!(report.changes.len(), 256);
    assert!(report.truncated);
    assert_eq!(report.writable(), Err(Fault::Dirty));
    assert!(report.reference().unwrap().len() <= 8192);
}

#[test]
fn project_git_publish_requires_the_same_pinned_target_and_binding() {
    let mut f = Fixture::new();
    let repo = f.repo();
    let plan = Plan::create(&repo, "guard").unwrap();
    let scan = Snapshot::capture(&repo).unwrap();
    let (next, _) = publish(f.scope(), &repo, &scan, &plan).unwrap();
    let stale = next.path.with_file_name("moved");
    fs::rename(&next.path, &stale).unwrap();
    fs::create_dir(&next.path).unwrap();
    assert_eq!(bind(&mut f.db, 1, f.bound, &next), Err(Fault::Stale));
    assert_eq!(
        f.db.project_folder(1).unwrap().unwrap().bound_at_ms,
        f.bound
    );
    assert_eq!(f.repo().path, f.root);
    assert_eq!(fs::read(stale.join("README.md")).unwrap(), b"offline\n");
}

#[test]
fn project_git_packed_objects_work_without_following_alternates_or_inheriting_attributes() {
    let f = Fixture::new();
    let objects = f.root.join(".git/objects");
    fixture_git(
        &f.root,
        &["pack-objects", "--all", ".git/objects/pack/pack"],
    );
    let loose = f.root.parent().unwrap().join("loose");
    fs::create_dir(&loose).unwrap();
    for item in fs::read_dir(&objects).unwrap() {
        let item = item.unwrap();
        if item.file_name().len() == 2 {
            fs::rename(item.path(), loose.join(item.file_name())).unwrap();
        }
    }
    fs::write(objects.join("info/alternates"), "/unselected/alternate\n").unwrap();
    let repo = f.repo();
    let snapshot = Snapshot::capture(&repo).unwrap();
    assert!(!snapshot
        .scratch
        .git
        .join("objects/info/alternates")
        .exists());
    snapshot.report.writable().unwrap();
    fs::write(f.root.join("README.md"), "new text\n").unwrap();
    let updated = Snapshot::capture(&repo).unwrap();
    assert!(updated.diff(&repo, 0).unwrap().contains("-offline"));
}

#[test]
fn project_git_tracked_handoff_survives_interruption_but_private_backups_stay_outside() {
    let f = Fixture::new();
    let dir = f.root.join(".libravion");
    fs::create_dir(&dir).unwrap();
    fs::write(dir.join("CONTEXT.md"), "handoff\n").unwrap();
    fixture_git(&f.root, &["add", "--", ".libravion/CONTEXT.md"]);
    let tree = fixture_git(&f.root, &["write-tree"]);
    let author = "Fixture <offline@example.invalid> 1700000000 +0000";
    fs::write(
        f._base.path().join("fixture-object"),
        format!("tree {tree}\nauthor {author}\ncommitter {author}\n\ntracked handoff\n"),
    )
    .unwrap();
    let commit = fixture_git(
        &f.root,
        &["hash-object", "-w", "-t", "commit", "../fixture-object"],
    );
    fs::write(f.root.join(".git/refs/heads/main"), format!("{commit}\n")).unwrap();
    fs::create_dir_all(f.root.join(".git/info")).unwrap();
    fs::write(f.root.join(".git/info/exclude"), ".libravion/*.bak\n").unwrap();
    fs::write(dir.join("private.bak"), "stay private").unwrap();
    let repo = f.repo();
    let scan = Snapshot::capture(&repo).unwrap();
    let plan = Plan::create(&repo, "handoff").unwrap();
    INTERRUPT.set(Some(Phase::Branched));
    let result = publish(f.scope(), &repo, &scan, &plan);
    INTERRUPT.set(None);
    assert!(matches!(result, Err(Fault::Partial)));
    drop(scan);
    let fresh = f.repo();
    let journal = Journal::load(f.scope(), &fresh).unwrap().unwrap();
    let status = Snapshot::capture(&fresh).unwrap();
    let review = journal.review(f.scope(), &fresh, Some(&status)).unwrap();
    let allowed = journal
        .check(
            f.scope(),
            &fresh,
            &status,
            &review.snapshot,
            Decision::Finish,
        )
        .unwrap();
    let target = journal.advance(&fresh, allowed.phase.unwrap()).unwrap();
    assert_eq!(
        fs::read(target.path.join(".libravion/CONTEXT.md")).unwrap(),
        b"handoff\n"
    );
    assert!(!target.path.join(".libravion/private.bak").exists());
    assert_eq!(fs::read(dir.join("private.bak")).unwrap(), b"stay private");
}

#[test]
fn project_git_context_document_is_visible_but_backups_remain_private_and_dirty() {
    let f = Fixture::new();
    let repo = f.repo();
    let context = f.root.join(".libravion");
    fs::create_dir(&context).unwrap();
    fs::write(context.join("CONTEXT.md"), "# 项目目标\n计划\n").unwrap();
    fs::write(
        context.join("CONTEXT.0011223344556677.bak"),
        "never copy me",
    )
    .unwrap();
    let snapshot = Snapshot::capture(&repo).unwrap();
    let report = &snapshot.report;
    assert_eq!(report.hidden, 1);
    assert_eq!(report.changes.len(), 1);
    assert_eq!(report.changes[0].path, ".libravion/CONTEXT.md");
    assert_eq!(report.writable(), Err(Fault::Dirty));
    assert_eq!(
        fs::metadata(
            snapshot
                .scratch
                .tree
                .join(".libravion/CONTEXT.0011223344556677.bak")
        )
        .unwrap()
        .len(),
        0
    );
    assert!(!report.reference().unwrap().contains(".bak"));
    assert!(snapshot.diff(&repo, 0).unwrap().contains("项目目标"));
    fs::create_dir_all(f.root.join(".git/info")).unwrap();
    fs::write(f.root.join(".git/info/exclude"), ".libravion/*.bak\n").unwrap();
    assert_eq!(Snapshot::capture(&repo).unwrap().report.hidden, 0);
}
#[test]
fn project_git_review_is_bound_to_the_visible_bytes_and_survives_reopen_without_writing_git() {
    use super::{review::response, Action, Verdict};
    let _guard = super::TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut f = Fixture::new();
    let file = f.root.join("src/初始 file.txt");
    fs::write(&file, "proposed\n").unwrap();
    let index = fs::read(f.root.join(".git/index")).unwrap();
    let repo = f.repo();
    let captured = Snapshot::capture(&repo).unwrap();
    let patch = captured.diff(&repo, 0).unwrap();
    let request = |report: &super::shadow::Report| Action::Diff {
        snapshot: report.snapshot.clone(),
        change: 0,
    };
    let report = &captured.report;
    let preview = response(&f.db, f.scope(), report, 0, &patch, request(report)).unwrap();
    assert_eq!(preview["review"]["revision"], 0);
    assert!(!f.db.0.table_exists(None, "project_git_review_v1").unwrap());
    let stamp = preview["review"]["stamp"].as_str().unwrap();
    let mark = |revision, verdict| Action::Review {
        snapshot: report.snapshot.clone(),
        change: 0,
        stamp: stamp.into(),
        revision,
        verdict,
    };
    assert_eq!(
        response(
            &f.db,
            f.scope(),
            report,
            0,
            "+different",
            mark(0, Verdict::Accepted)
        ),
        Err(Fault::Stale)
    );
    let mut rebound = f.scope();
    rebound.bound += 1;
    assert_eq!(
        response(
            &f.db,
            rebound,
            report,
            0,
            &patch,
            mark(0, Verdict::Accepted)
        ),
        Err(Fault::Stale)
    );
    let saved = response(
        &f.db,
        f.scope(),
        report,
        0,
        &patch,
        mark(0, Verdict::Changes),
    )
    .unwrap();
    assert_eq!(saved["review"]["verdict"], "changes");
    assert!(saved.get("patch").is_none());
    assert_eq!(
        response(
            &f.db,
            f.scope(),
            report,
            0,
            &patch,
            mark(0, Verdict::Accepted)
        ),
        Err(Fault::Stale)
    );
    assert_eq!(
        response(
            &f.db,
            f.scope(),
            report,
            0,
            &patch,
            mark(1, Verdict::Changes)
        ),
        Err(Fault::Stale)
    );
    let accepted = response(
        &f.db,
        f.scope(),
        report,
        0,
        &patch,
        mark(1, Verdict::Accepted),
    )
    .unwrap();
    assert_eq!(accepted["review"]["revision"], 2);
    assert_eq!(accepted["review"]["verdict"], "accepted");
    let backup = f._base.path().join("backup.sqlite");
    f.db.backup_to(&backup).unwrap();
    f.db = Store::open(&backup).unwrap();
    let new_repo = f.repo();
    let reopened = Snapshot::capture(&new_repo).unwrap();
    let diff = reopened.diff(&new_repo, 0).unwrap();
    let fresh = &reopened.report;
    let read = response(&f.db, f.scope(), fresh, 0, &diff, request(fresh)).unwrap();
    assert_eq!(read["review"], accepted["review"]);
    assert_eq!(fs::read_to_string(&file).unwrap(), "proposed\n");
    assert_eq!(fs::read(f.root.join(".git/index")).unwrap(), index);
    fs::write(&file, "revised\n").unwrap();
    let mut changed = Snapshot::capture(&new_repo).unwrap();
    let revised = changed.diff(&new_repo, 0).unwrap();
    let next = &changed.report;
    let no_decision = response(&f.db, f.scope(), next, 0, &revised, request(next)).unwrap();
    assert_eq!(no_decision["review"]["verdict"], serde_json::Value::Null);
    assert_ne!(no_decision["review"]["stamp"], stamp);
    assert_eq!(
        response(
            &f.db,
            f.scope(),
            next,
            0,
            &revised,
            mark(2, Verdict::Changes)
        ),
        Err(Fault::Stale)
    );
    changed.report.truncated = true;
    let partial = &changed.report;
    assert!(
        response(&f.db, f.scope(), partial, 0, &revised, request(partial))
            .unwrap()
            .get("review")
            .is_none()
    );
}

#[test]
fn project_git_review_does_not_accept_a_path_or_an_executable_decision() {
    use serde_json::json;
    let mut action = json!({"op":"review","snapshot":"a".repeat(64),"change":0,"stamp":"b".repeat(64),"revision":0,"verdict":"accepted"});
    assert!(serde_json::from_value::<super::Action>(action.clone()).is_ok());
    action["path"] = json!("src/example");
    assert!(serde_json::from_value::<super::Action>(action.clone()).is_err());
    action.as_object_mut().unwrap().remove("path");
    action["verdict"] = json!("apply");
    assert!(serde_json::from_value::<super::Action>(action).is_err());
}
#[test]
fn project_git_literal_search_is_read_only_tracked_and_scoped_to_the_private_snapshot() {
    use super::source_search::search;
    let _guard = super::TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let f = Fixture::new();
    let write = |path: &str, value: &str| fs::write(f.root.join(path), value).unwrap();
    write("src/示例.rs", "original\n");
    write("src/withheld.rs", "Cedar.*hidden\npassword: synthetic\n");
    write("src/.hidden.ts", "Cedar.*hidden\n");
    write("src/ambiguous.ts", "Cedar.*hidden\rreplace\n");
    write("src/invisible.ts", "Cedar.*hidden\u{200d}\n");
    write("src/private-key.ts", "Cedar.*hidden\n");
    write("src/over.ts", &format!("Cedar.*{}", "x".repeat(262144)));
    write(
        "src/blocked.md",
        "<system-reminder>masked</system-reminder>\nCedar.*hidden\n",
    );
    write("src/other.json", "Cedar.*hidden");
    fs::write(f.root.join("src/binary.ts"), b"Cedar.*hidden\x00").unwrap();
    fixture_git(&f.root, &["add", "--", "src"]);
    write("src/ignored.rs", "Cedar.*not-tracked");
    write(
        "src/示例.rs",
        "before\r\nCedar.*函数\r\nafter\r\noutside\r\n",
    );
    let saved_index = fs::read(f.root.join(".git/index")).unwrap();
    let repo = f.repo();
    let snap = Snapshot::capture(&repo).unwrap();
    let status = &snap.report.snapshot;
    assert_eq!(
        search(&snap, "Cedar.*").unwrap(),
        serde_json::json!({
            "snapshot":status,"limited":true,
            "hits":[{"path":"src/示例.rs","first":1,"line":2,"lines":["before","Cedar.*函数","after"]}]
        })
    );
    let chinese = search(&snap, "函数").unwrap();
    assert_eq!(chinese["hits"][0]["line"], 2);
    assert_eq!(
        search(&snap, "offline").unwrap()["hits"][0]["path"],
        "README.md"
    );
    assert_eq!(
        search(&snap, "Cedar(.*)").unwrap()["hits"],
        serde_json::json!([])
    );
    for needle in [
        "",
        "a",
        " Cedar",
        "line\nnext",
        "password: fixture",
        "<system-reminder>",
        &"x".repeat(129),
    ] {
        assert_eq!(search(&snap, needle), Err(Fault::Protected));
    }
    assert_eq!(saved_index, fs::read(f.root.join(".git/index")).unwrap());
    snap.revalidate(&repo).unwrap();
    write("src/示例.rs", "updated\n");
    assert_eq!(snap.revalidate(&repo), Err(Fault::Stale));
    assert_eq!(
        Snapshot::capture(&repo).unwrap().report.check(status),
        Err(Fault::Stale)
    );
    let invalid =
        serde_json::json!({"op":"search","snapshot":status,"needle":"Cedar","path":"README.md"});
    assert!(serde_json::from_value::<super::Action>(invalid).is_err());
}

#[test]
fn project_git_search_caps_results_and_rejects_a_link_in_the_private_checkout() {
    use super::source_search::search;
    let _guard = super::TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let f = Fixture::new();
    fs::write(f.root.join("README.md"), "match\n".repeat(41)).unwrap();
    let snap = Snapshot::capture(&f.repo()).unwrap();
    let limited = search(&snap, "match").unwrap();
    assert_eq!(limited["hits"].as_array().unwrap().len(), 40);
    assert_eq!(limited["limited"], true);
    let copy = snap.scratch.tree.join("README.md");
    fs::rename(&copy, snap.scratch.base.path().join("retained")).unwrap();
    symlink(f.root.join("README.md"), copy).unwrap();
    assert!(search(&snap, "match").is_err());
}

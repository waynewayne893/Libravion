use super::{
    journal::{Journal, Phase, Scope},
    repository::{same, Repository},
    review,
    shadow::Snapshot,
    worktree::{bind, publish, Plan},
    Action, Decision, Fault, Local, Request,
};
use crate::{engineering, native_preview, project_context, Core, Store};
use serde_json::{json, Value};
use std::sync::{mpsc, Mutex};
use tauri::{Manager, WebviewWindow};

static OPERATION: Mutex<()> = Mutex::new(());

pub(super) fn reference(db: &Store, project: i64) -> Local<String> {
    let _operation = OPERATION.try_lock().map_err(|_| Fault::Busy)?;
    let (bound, repo) = Repository::bound(db, project, None)?;
    let snapshot = Snapshot::capture(&repo)?;
    recheck(db, project, bound.bound_at_ms, &repo)?;
    snapshot.report.reference()
}

pub(super) fn excerpt(
    db: &Store,
    project: i64,
    selection: &super::SourceSelection,
) -> Local<String> {
    let _operation = OPERATION.try_lock().map_err(|_| Fault::Busy)?;
    let (bound, repo) = Repository::bound(db, project, None)?;
    let snapshot = Snapshot::capture(&repo)?;
    let text = super::source_search::excerpt(&snapshot, selection)?;
    let fresh = recheck(db, project, bound.bound_at_ms, &repo)?;
    snapshot.revalidate(&fresh)?;
    recheck(db, project, bound.bound_at_ms, &fresh)?;
    Ok(text)
}

fn recheck(db: &Store, project: i64, bound: i64, prior: &Repository) -> Local<Repository> {
    let (_, fresh) = Repository::bound(db, project, Some(bound))?;
    if !same(&prior.root, &fresh.root)?
        || !same(&prior.common, &fresh.common)?
        || !same(&prior.admin, &fresh.admin)?
        || prior.trees != fresh.trees
        || prior.partial != fresh.partial
        || prior.branches != fresh.branches
        || prior.branches_partial != fresh.branches_partial
    {
        return Err(Fault::Stale);
    }
    Ok(fresh)
}

fn confirm(window: &WebviewWindow, prompt: (&'static str, String, &'static str)) -> Local<bool> {
    let (send, recv) = mpsc::sync_channel(1);
    window
        .run_on_main_thread(move || {
            let (title, body, action) = prompt;
            let _ = send.send(crate::mac_desktop::dialog(title, &body, Some(action)));
        })
        .map_err(|_| Fault::Busy)?;
    recv.recv().map_err(|_| Fault::Busy)
}

pub(super) fn handle(window: &WebviewWindow, project: i64, request: Request) -> Local<Value> {
    const MAX_SAFE: i64 = (1 << 53) - 1;
    if !(1..=MAX_SAFE).contains(&project) || !(0..=MAX_SAFE).contains(&request.bound_at_ms) {
        return Err(Fault::Stale);
    }
    let expected = match &request.action {
        Action::Status {} => None,
        Action::Create { snapshot, .. }
        | Action::Recover { snapshot, .. }
        | Action::Switch { snapshot, .. }
        | Action::Search { snapshot, .. }
        | Action::Review { snapshot, .. }
        | Action::Diff { snapshot, .. } => Some(snapshot),
    };
    if expected.is_some_and(|stamp| {
        stamp.len() != 64
            || !stamp
                .bytes()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
    }) {
        return Err(Fault::Stale);
    }
    let _operation = OPERATION.try_lock().map_err(|_| Fault::Busy)?;
    let core = window.state::<Core>();
    let _updates = core
        .updates
        .begin_agent_operation()
        .map_err(|_| Fault::Busy)?;
    let bound = request.bound_at_ms;
    let db = || core.db().map_err(|_| Fault::Busy);
    let repo = {
        let store = db()?;
        Repository::bound(&store, project, Some(bound))?.1
    };
    let scope = Scope {
        data: &core.data_root,
        project,
        bound,
    };
    let journal = Journal::load(scope, &repo)?;
    if let Some(pending) = &journal {
        match &request.action {
            Action::Status {} => {
                // A dirty or unsupported checkout still gets a read-only
                // inventory. No usable snapshot means no recovery permission.
                let scan = Snapshot::capture(&repo).ok();
                let review = pending.review(scope, &repo, scan.as_ref())?;
                let store = db()?;
                recheck(&store, project, bound, &repo)?;
                return Ok(json!({"recovery": review}));
            }
            Action::Recover { .. } => (),
            _ => return Err(Fault::Partial),
        }
    }
    let snapshot = Snapshot::capture(&repo)?;
    if let Some(expected) = expected.filter(|_| journal.is_none()) {
        snapshot.report.check(expected)?;
    }
    enum Intent {
        Change(Plan),
        Recover(Journal, Decision),
    }
    let (expected, plan) = match request.action {
        Action::Status {} => {
            let store = db()?;
            recheck(&store, project, bound, &repo)?;
            return serde_json::to_value(&snapshot.report).map_err(|_| Fault::Layout);
        }
        Action::Search { needle, .. } => {
            let result = super::source_search::search(&snapshot, &needle)?;
            let current = {
                let store = db()?;
                recheck(&store, project, bound, &repo)?
            };
            snapshot.revalidate(&current)?;
            let store = db()?;
            recheck(&store, project, bound, &current)?;
            return Ok(result);
        }
        action @ (Action::Diff { change, .. } | Action::Review { change, .. }) => {
            let text = snapshot.diff(&repo, change)?;
            let current = {
                let store = db()?;
                recheck(&store, project, bound, &repo)?
            };
            snapshot.revalidate(&current)?;
            let store = db()?;
            recheck(&store, project, bound, &current)?;
            return review::response(&store, scope, &snapshot.report, change, &text, action);
        }
        Action::Create {
            snapshot: expected,
            branch,
        } => (expected, Intent::Change(Plan::create(&repo, &branch)?)),
        Action::Switch {
            snapshot: expected,
            worktree,
        } => (expected, Intent::Change(Plan::switch(&repo, worktree)?)),
        Action::Recover {
            snapshot: expected,
            decision,
        } => (
            expected,
            Intent::Recover(journal.ok_or(Fault::Stale)?, decision),
        ),
    };
    snapshot.report.writable()?;
    let prompt = match &plan {
        Intent::Change(action) => action.confirmation(&repo, project)?,
        Intent::Recover(journal, decision) => {
            let review = journal.check(scope, &repo, &snapshot, &expected, *decision)?;
            journal.confirmation(&repo, &review, *decision)?
        }
    };
    drop(snapshot);
    if !crate::collect_active_tasks(window.app_handle()).is_empty() {
        return Err(Fault::Busy);
    }
    // Never hold a DB/registry/workbench mutex across a modal interaction.
    if !confirm(window, prompt)? {
        return Ok(json!({"changed": false}));
    }
    let current = {
        let store = db()?;
        recheck(&store, project, bound, &repo)?
    };
    let fresh = Snapshot::capture(&current)?;
    if matches!(plan, Intent::Change(_)) {
        fresh.report.check(&expected)?;
    }
    fresh.report.writable()?;
    let target = match &plan {
        Intent::Change(Plan::Switch(tree)) => {
            let target = current.target(tree)?;
            let scan = Snapshot::capture(&target)?;
            scan.report.writable()?;
            Some((target, scan))
        }
        _ => None,
    };
    // Admission and publication are one serialized operation. Retain all
    // existing UNKNOWN, pending work and updater vetoes on the write path.
    if !crate::collect_active_tasks(window.app_handle()).is_empty() {
        return Err(Fault::Busy);
    }
    let registry = core.registry.try_lock().map_err(|_| Fault::Busy)?;
    if !registry.active_tasks().is_empty() || core.control.requested().map_err(|_| Fault::Busy)? {
        return Err(Fault::Busy);
    }
    let bench = window.state::<engineering::Workbench>();
    let _binding = bench.binding_guard(project).map_err(|_| Fault::Busy)?;
    let mut store = db()?;
    engineering::check_rebind(&store, project).map_err(|_| Fault::Busy)?;
    if store.unsettled_turn_count().map_err(|_| Fault::Busy)? != 0 {
        return Err(Fault::Busy);
    }
    let source = recheck(&store, project, bound, &current)?;
    if matches!(plan, Intent::Change(_)) && Journal::load(scope, &source)?.is_some() {
        return Err(Fault::Partial);
    }
    let (next, published) = match (target, plan) {
        (Some((target, scan)), Intent::Change(Plan::Switch(tree))) => {
            let fresh_target = source.target(&tree)?;
            if !same(&target.root, &fresh_target.root)?
                || !same(&target.admin, &fresh_target.admin)?
            {
                return Err(Fault::Stale);
            }
            fresh.revalidate(&source)?;
            scan.revalidate(&fresh_target)?;
            (fresh_target, None)
        }
        (None, Intent::Change(create @ Plan::Create { .. })) => {
            let (next, journal) = publish(scope, &source, &fresh, &create)?;
            (next, Some(journal))
        }
        (None, Intent::Recover(journal, decision)) => {
            let review = journal.check(scope, &source, &fresh, &expected, decision)?;
            if decision == Decision::Clear {
                journal.retire(&source, &fresh, review.phase == Some(Phase::Published))?;
                return Ok(json!({"changed":false,"cleared":true}));
            }
            let next = journal
                .advance(&source, review.phase.ok_or(Fault::Stale)?)
                .map_err(|_| Fault::Partial)?;
            Snapshot::capture(&next)
                .and_then(|s| s.report.writable())
                .map_err(|_| Fault::Partial)?;
            (next, Some(journal))
        }
        _ => return Err(Fault::Stale),
    };
    let update = project_context::revoke_for_binding(
        &store,
        &window.state::<native_preview::Host>(),
        project,
    )
    .map_err(|_| Fault::Busy)
    .and_then(|_| bind(&mut store, project, bound, &next));
    if let Some(journal) = published {
        update.map_err(|_| Fault::Partial)?;
        // A crash or failure here leaves the *new* binding in effect. Its
        // next status can acknowledge the receipt, never rebind a second time.
        let pending = journal.retire(&source, &fresh, true).is_err();
        return Ok(json!({"changed": true, "pending": pending}));
    }
    update?;
    Ok(json!({"changed": true}))
}

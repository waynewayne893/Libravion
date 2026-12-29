use super::*;
use crate::human_terminal::tests::Fixture;

const BOOT: &str = "00224000-bbcc-4738-a408-19c81401963c";
const OTHER: &str = "01111000-bbcc-4738-a408-19c81401963c";

#[test]
fn a_reopened_workspace_keeps_the_exact_blocker_until_verified_reboot() -> Result<()> {
    let f = Fixture::new()?;
    let db = &f.db;
    assert!(pending(db)?.is_none());
    assert!(Ticket::record(db, 1, f.bound + 1, BOOT.into()).is_err());
    assert!(Ticket::record(db, 1, f.bound, "invalid".into()).is_err());
    let ticket = Ticket::record(db, 1, f.bound, BOOT.into())?;
    assert!(Ticket::record(db, 1, f.bound, BOOT.into()).is_err());
    assert!(engineering::check_rebind(db, 1).is_err());
    assert!(engineering::check_rebind(db, 2).is_ok());
    assert!(unresolved(db, None)?);
    // A crash can occur before exec, after exec, or while recording an
    // observation. None of them can be distinguished by a missing wait.
    drop(f.db);
    let db = Store::open(&f.file)?;
    assert_eq!(
        pending(&db)?,
        Some((ticket.clone(), Observation::default()))
    );
    assert!(ticket.after_reboot(&db, BOOT).is_err());
    assert!(ticket
        .after_reboot(&db, &BOOT.to_ascii_uppercase())
        .is_err());
    assert!(ticket.after_reboot(&db, "invalid").is_err());
    let mut stale = ticket.clone();
    stale.bound += 1;
    assert!(stale.after_reboot(&db, OTHER).is_err());
    stale = ticket.clone();
    stale.request = "0".repeat(32);
    assert!(stale.after_reboot(&db, OTHER).is_err());
    assert!(unresolved(&db, None)?);
    ticket.after_reboot(&db, OTHER)?;
    assert!(!unresolved(&db, None)?);
    assert!(ticket.after_reboot(&db, OTHER).is_err());
    assert!(ticket
        .observe(&db, Observation::from_wait(0, Some(true)))
        .is_err());
    let next = Ticket::record(&db, 1, f.bound, OTHER.into())?;
    assert_ne!(next.request, ticket.request);
    assert!(!ticket.rebooted(BOOT));
    assert_ne!(ticket.session, next.session);
    assert!(ticket.after_reboot(&db, OTHER).is_err());
    assert!(unresolved(&db, None)?);
    Ok(())
}

#[test]
fn shell_wait_and_empty_group_are_not_detached_descendant_exit_proof() -> Result<()> {
    let f = Fixture::new()?;
    for (status, empty, code, signal) in [
        (0, Some(true), Some(0), None),
        (7 << 8, Some(false), Some(7), None),
        (libc::SIGKILL, None, None, Some(9)),
    ] {
        let t = Ticket::record(&f.db, 1, f.bound, BOOT.into())?;
        let seen = Observation::from_wait(status, empty);
        assert_eq!((seen.exit_code, seen.signal), (code, signal));
        t.observe(&f.db, seen)?;
        assert!(t.observe(&f.db, seen).is_err());
        assert_eq!(pending(&f.db)?, Some((t.clone(), seen)));
        assert!(unresolved(&f.db, None)?);
        assert!(engineering::check_rebind(&f.db, 1).is_err());
        assert!(t.after_reboot(&f.db, BOOT).is_err());
        t.after_reboot(&f.db, OTHER)?;
    }
    Ok(())
}

#[test]
fn migration_uses_no_terminal_contents_and_loss_of_the_table_fails_closed() -> Result<()> {
    let db = Store(rusqlite::Connection::open_in_memory()?, None);
    db.0.execute_batch("CREATE TABLE projects(id INTEGER PRIMARY KEY); PRAGMA user_version=12;")?;
    assert!(pending(&db)?.is_none());
    db.0.execute_batch(include_str!("../../human_terminal_v13.sql"))?;
    let columns: Vec<String> =
        db.0.prepare("SELECT name FROM pragma_table_info('human_terminal_runs')")?
            .query_map([], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?;
    assert_eq!(
        columns,
        [
            "session",
            "request",
            "project",
            "bound",
            "boot",
            "exit_code",
            "exit_signal",
            "group_empty",
            "recovered_boot"
        ]
    );
    db.0.execute_batch("PRAGMA user_version=13; DROP TABLE human_terminal_runs;")?;
    assert!(pending(&db).is_err());
    assert!(engineering::check_rebind(&db, 1).is_err());
    Ok(())
}

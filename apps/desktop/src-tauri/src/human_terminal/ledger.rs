//! Commit before fork. A row with no reboot receipt is always unresolved,
//! including after a crash between launch and the first status update.
use super::*;
use crate::native::darwin_session::{boot_session_uuid, valid_boot_uuid};
use rusqlite::params;

#[derive(Debug, PartialEq, Eq, Clone)]
pub(super) struct Ticket {
    pub session: i64,
    pub project: i64,
    pub bound: i64,
    pub request: String,
    boot: String,
}

#[derive(Default, Copy, Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Observation {
    pub exit_code: Option<i32>,
    pub signal: Option<i32>,
    pub group_empty: Option<bool>,
}

impl Observation {
    pub fn from_wait(status: i32, group_empty: Option<bool>) -> Self {
        if libc::WIFEXITED(status) {
            Self {
                exit_code: Some(libc::WEXITSTATUS(status)),
                signal: None,
                group_empty,
            }
        } else if libc::WIFSIGNALED(status) {
            Self {
                exit_code: None,
                signal: Some(libc::WTERMSIG(status)),
                group_empty,
            }
        } else {
            Self::default()
        }
    }
}

pub(super) fn pending(db: &Store) -> Result<Option<(Ticket, Observation)>> {
    if !db.0.table_exists(None, "human_terminal_runs")? {
        // Accommodate pre-migration readers and old synthetic fixtures only.
        let version: i64 =
            db.0.pragma_query_value(None, "user_version", |r| r.get(0))?;
        return if version < 13 {
            Ok(None)
        } else {
            Err("终端记录缺失".into())
        };
    }
    let mut statement = db.0.prepare(
        "SELECT session,project,bound,request,boot,exit_code,exit_signal,group_empty
         FROM human_terminal_runs WHERE recovered_boot IS NULL LIMIT 2",
    )?;
    let mut rows = statement.query([])?;
    let Some(row) = rows.next()? else {
        return Ok(None);
    };
    let ticket = Ticket {
        session: row.get(0)?,
        project: row.get(1)?,
        bound: row.get(2)?,
        request: row.get(3)?,
        boot: row.get(4)?,
    };
    let observation = Observation {
        exit_code: row.get(5)?,
        signal: row.get(6)?,
        group_empty: row.get(7)?,
    };
    if rows.next()?.is_some()
        || ticket.session < 1
        || !valid_id(ticket.project)
        || !(0..=MAX_SAFE).contains(&ticket.bound)
        || !valid_request(&ticket.request)
        || !valid_boot_uuid(&ticket.boot)
    {
        return Err("终端记录不完整".into());
    }
    Ok(Some((ticket, observation)))
}

impl Ticket {
    pub fn reserve(db: &Store, project: i64, bound: i64) -> Result<Self> {
        Self::record(db, project, bound, boot_session_uuid()?)
    }

    #[cfg(test)]
    pub(super) fn synthetic(db: &Store, project: i64, bound: i64) -> Result<Self> {
        Self::record(
            db,
            project,
            bound,
            "00000000-0000-4000-8000-000000000001".into(),
        )
    }

    fn record(db: &Store, project: i64, bound: i64, boot: String) -> Result<Self> {
        if !valid_boot_uuid(&boot)
            || !valid_id(project)
            || !(0..=MAX_SAFE).contains(&bound)
            || !db.0.is_autocommit()
            || pending(db)?.is_some()
        {
            return Err("已有终端待核对".into());
        }
        let request = db.runtime_id()?;
        let tx = db.0.unchecked_transaction()?;
        if tx.execute(
            "INSERT INTO human_terminal_runs(request,project,bound,boot)
             SELECT ?1,project_id,bound_at_ms,?4 FROM project_folders
             WHERE project_id=?2 AND bound_at_ms=?3",
            params![request, project, bound, boot],
        )? != 1
        {
            return Err("终端项目绑定已改变".into());
        }
        let session = tx.last_insert_rowid();
        tx.commit()?;
        let ticket = Self {
            session,
            project,
            bound,
            request,
            boot,
        };
        if pending(db)?.is_none_or(|(t, obs)| t != ticket || obs != Observation::default()) {
            return Err("终端预约未确认".into());
        }
        Ok(ticket)
    }

    /// A confirmed shell wait is displayed separately. It can never release
    /// the lease, even when kill(-pgid, 0) reports an empty process group.
    pub fn observe(&self, db: &Store, observation: Observation) -> Result<()> {
        if db.0.execute(
            "UPDATE human_terminal_runs SET exit_code=?1,exit_signal=?2,group_empty=?3
             WHERE session=?4 AND request=?5 AND project=?6 AND bound=?7 AND boot=?8
               AND recovered_boot IS NULL AND exit_code IS NULL AND exit_signal IS NULL",
            params![
                observation.exit_code,
                observation.signal,
                observation.group_empty,
                self.session,
                self.request,
                self.project,
                self.bound,
                self.boot
            ],
        )? != 1
        {
            return Err("终端记录已改变".into());
        }
        Ok(())
    }

    pub fn can_recover(&self) -> bool {
        boot_session_uuid().is_ok_and(|boot| self.rebooted(&boot))
    }

    fn rebooted(&self, boot: &str) -> bool {
        valid_boot_uuid(&self.boot)
            && valid_boot_uuid(boot)
            && !self.boot.eq_ignore_ascii_case(boot)
    }

    pub fn recover(&self, db: &Store) -> Result<()> {
        self.after_reboot(db, &boot_session_uuid()?)
    }

    fn after_reboot(&self, db: &Store, boot: &str) -> Result<()> {
        if !self.rebooted(boot)
            || !db.0.is_autocommit()
            || db.0.execute(
                "UPDATE human_terminal_runs SET recovered_boot=?1
                 WHERE session=?2 AND project=?3 AND request=?4 AND bound=?5 AND boot=?6
                   AND recovered_boot IS NULL AND lower(boot)<>lower(?1)",
                params![
                    boot,
                    self.session,
                    self.project,
                    self.request,
                    self.bound,
                    self.boot
                ],
            )? != 1
        {
            return Err("系统重启或终端归属未确认".into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;

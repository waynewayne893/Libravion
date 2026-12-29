//! Keep the v14 turns table conservative for older readers. Only an exact,
//! released failure receipt can refine 'unknown' for current readers. There
//! is no implicit conversion to a successful reply or a retryable thread.
use super::{changed, params, Connection, Result, Store};
use crate::native::turn_outcome::Unsuccessful;
use rusqlite::OptionalExtension;

const TABLE: &str = "CREATE TABLE codex_terminal_v1(
    local_turn INTEGER PRIMARY KEY,
    session INTEGER NOT NULL,
    runtime TEXT NOT NULL,
    request TEXT NOT NULL UNIQUE,
    thread TEXT NOT NULL,
    native_turn TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK(outcome IN ('failed','interrupted','empty')),
    release TEXT NOT NULL CHECK(release IN ('runtime_exited','cancel_tree_exited'))
) STRICT";

fn schema(db: &Connection) -> Result<Option<String>> {
    Ok(db
        .query_row(
            "SELECT sql FROM main.sqlite_schema WHERE name='codex_terminal_v1' COLLATE NOCASE",
            [],
            |r| r.get(0),
        )
        .optional()?)
}

pub(super) fn project(db: &Connection) -> Result<()> {
    db.execute_batch("DROP VIEW IF EXISTS temp.codex_turns")?;
    // A missing or incompatible extension confers no authority.
    if schema(db)?.as_deref() != Some(TABLE) {
        db.execute_batch(
            "CREATE TEMP VIEW codex_turns AS
            SELECT t.*, t.state AS effective_state FROM main.turns t",
        )?;
    } else {
        db.execute_batch(
            "CREATE TEMP VIEW codex_turns AS
            SELECT t.*, CASE WHEN t.state='unknown' AND t.reply IS NULL
                AND c.outcome IN ('failed','interrupted','empty')
                AND c.release IN ('runtime_exited','cancel_tree_exited')
                AND c.runtime<>'' AND c.request<>'' AND c.thread<>'' AND c.native_turn<>''
                THEN CASE c.outcome WHEN 'interrupted' THEN 'interrupted' ELSE 'failed' END
                ELSE t.state END AS effective_state
            FROM main.turns t
            LEFT JOIN main.codex_terminal_v1 c ON c.local_turn=t.id AND c.session=t.session
                AND c.runtime=t.runtime_id AND c.request=t.request_id AND c.native_turn=t.native_id
                AND c.thread=(SELECT s.thread FROM main.sessions s WHERE s.id=t.session)",
        )?;
    }
    Ok(())
}

impl Store {
    // Called only after a matching terminal and a successful Registry::close.
    pub(crate) fn record_unsuccessful(
        &mut self,
        id: i64,
        proof: &Unsuccessful,
        cancelled: bool,
    ) -> Result<()> {
        let tx = self.0.transaction()?;
        match schema(&tx)?.as_deref() {
            None => {
                tx.execute_batch(TABLE)?;
                project(&tx)?;
            }
            Some(TABLE) => {}
            _ => return Err("轮次回执存储不兼容，保留待核对状态".into()),
        }
        let b = &proof.binding;
        let release = if cancelled {
            if !cfg!(windows) {
                return Err("缺少进程树退出证据".into());
            }
            "cancel_tree_exited"
        } else {
            "runtime_exited"
        };
        changed(tx.execute(
            "INSERT INTO codex_terminal_v1(local_turn,session,runtime,request,thread,native_turn,outcome,release)
                SELECT t.id,t.session,t.runtime_id,t.request_id,s.thread,t.native_id,?7,?8
                FROM turns t JOIN sessions s ON s.id=t.session
                WHERE t.id=?1 AND t.session=?2 AND t.runtime_id=?3 AND t.request_id=?4
                AND s.thread=?5 AND t.native_id=?6 AND t.reply IS NULL AND t.state='unknown'",
            params![id,b.session_id,b.runtime_id,b.request_id,b.thread_id,b.turn_id,proof.outcome,release],
        )?)?;
        let state: String = tx.query_row(
            "SELECT effective_state FROM codex_turns WHERE id=?",
            [id],
            |r| r.get(0),
        )?;
        if state
            != (if proof.outcome == "interrupted" {
                "interrupted"
            } else {
                "failed"
            })
        {
            return Err("无法确认该轮次的最终状态".into());
        }
        tx.commit()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Edit;

    #[test]
    fn sql_failure_or_replaced_receipt_table_never_unlocks_an_unresolved_turn() -> Result<()> {
        let mut st = Store::open(std::path::Path::new(":memory:"))?;
        st.edit(Edit::Session {
            project: None,
            name: "fixture".into(),
        })?;
        let id = st.reserve(
            1,
            "thread",
            "model",
            None,
            None,
            "hello",
            Some(("run", 1)),
            Some("request"),
        )?;
        st.acknowledge(id, "turn")?;
        let proof = Unsuccessful {
            outcome: "failed",
            binding: crate::stop::Binding {
                runtime_id: "run".into(),
                session_id: 1,
                request_id: "request".into(),
                thread_id: "thread".into(),
                turn_id: "turn".into(),
            },
        };
        assert!(st.record_unsuccessful(id, &proof, false).is_err());
        assert_eq!(st.snapshot()?["turns"][0]["state"], "pending");
        st.finish(id, None)?;
        st.0.execute_batch(TABLE)?;
        project(&st.0)?;
        st.0.execute_batch(
            "CREATE TRIGGER deny_terminal AFTER INSERT ON codex_terminal_v1
            BEGIN SELECT RAISE(ABORT,'write denied'); END;",
        )?;
        assert!(st.record_unsuccessful(id, &proof, false).is_err());
        assert_eq!(st.unsettled_turn_count()?, 1);
        st.0.execute_batch("DROP TRIGGER deny_terminal; DROP TABLE codex_terminal_v1;
            CREATE TABLE codex_terminal_v1(value TEXT); INSERT INTO codex_terminal_v1 VALUES('keep');")?;
        project(&st.0)?;
        assert!(st.record_unsuccessful(id, &proof, false).is_err());
        assert_eq!(st.unsettled_turn_count()?, 1);
        assert_eq!(
            st.0.query_row("SELECT value FROM codex_terminal_v1", [], |r| r
                .get::<_, String>(0))?,
            "keep"
        );
        Ok(())
    }
}

use super::decision;
use crate::Result;
use rusqlite::{params, Connection, OpenFlags, Transaction};
use std::{
    fs::{DirBuilder, File},
    os::unix::fs::DirBuilderExt,
    path::Path,
};

pub(super) struct Ledger {
    pub db: Connection,
    _owner: File,
}

// The quarantine semantics of one generation. Shared by the standalone
// quarantine and by the atomic close commit, so both apply exactly the same
// statements.
fn quarantine_in(tx: &Transaction, gen: i64, reason: &str) -> Result<()> {
    tx.execute("UPDATE request SET business='UNKNOWN' WHERE generation=? AND business IN ('PREPARED','RUNNING')",[gen])?;
    tx.execute("UPDATE runtime SET lease='QUARANTINED',reason=COALESCE(reason,?) WHERE generation=? AND lease IN ('STARTING','HELD')",params![reason,gen])?;
    Ok(())
}

// A fixed, private domain per application. Never fall back to another profile
// on a missing ledger, partial initialization or ownership conflict.
impl Ledger {
    pub fn open(base: &Path) -> Result<Self> {
        crate::dsh_live::check_workspace(base)?;
        let root = base.join("chat-only");
        let fresh = match DirBuilder::new().mode(0o700).create(&root) {
            Ok(()) => true,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => false,
            Err(e) => return Err(e.into()),
        };
        super::trust::private_dir(&root)?;
        let owner = File::open(&root)?;
        owner.try_lock()?;
        let mut flags = OpenFlags::SQLITE_OPEN_NOFOLLOW | OpenFlags::SQLITE_OPEN_READ_WRITE;
        if fresh {
            flags |= OpenFlags::SQLITE_OPEN_CREATE;
        }
        let mut db = Connection::open_with_flags(root.join("lease.sqlite3"), flags)?;
        db.busy_timeout(std::time::Duration::from_millis(200))?;
        db.execute_batch(
            "PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;",
        )?;
        if fresh {
            db.execute_batch("BEGIN IMMEDIATE;
                CREATE TABLE approval(id INTEGER PRIMARY KEY CHECK(id=1), pin TEXT NOT NULL,approved_at INTEGER NOT NULL,approver TEXT NOT NULL);
                CREATE TABLE runtime(
                  generation INTEGER PRIMARY KEY AUTOINCREMENT, boot TEXT NOT NULL, pin TEXT NOT NULL,
                  scope TEXT NOT NULL, pid INTEGER, pgid INTEGER,
                  root TEXT NOT NULL DEFAULT 'UNKNOWN', grp TEXT NOT NULL DEFAULT 'UNKNOWN',
                  descendants TEXT NOT NULL DEFAULT 'NOT_ASSESSED', lease TEXT NOT NULL DEFAULT 'STARTING',
                  reason TEXT, pipes INTEGER NOT NULL DEFAULT 0);
                CREATE UNIQUE INDEX owner ON runtime((1)) WHERE lease NOT IN ('CHAT_ONLY_QUIESCED','RECOVERED_BY_VERIFIED_REBOOT');
                CREATE TABLE request(
                  generation INTEGER NOT NULL REFERENCES runtime, id TEXT PRIMARY KEY, thread TEXT NOT NULL,
                  turn TEXT, business TEXT NOT NULL DEFAULT 'PREPARED', reply TEXT,
                  UNIQUE(generation,thread,turn));
                CREATE UNIQUE INDEX slot ON request(generation) WHERE business IN ('PREPARED','RUNNING','UNKNOWN');
                CREATE TABLE recovery(generation INTEGER PRIMARY KEY REFERENCES runtime, new_boot TEXT NOT NULL);
                PRAGMA user_version=1; COMMIT;")?;
        }
        if db.query_row("PRAGMA user_version",[],|r|r.get::<_,i64>(0))? != 1
          || db.query_row("PRAGMA integrity_check",[],|r|r.get::<_,String>(0))? != "ok"
          || db.prepare("PRAGMA foreign_key_check")?.exists([])?
          || db.prepare("SELECT 1 FROM runtime WHERE lease NOT IN ('HELD','STARTING','QUARANTINED','CHAT_ONLY_QUIESCED','RECOVERED_BY_VERIFIED_REBOOT')
            OR (lease='CHAT_ONLY_QUIESCED' AND (root!='WAIT:0' OR grp!='EMPTY_OBSERVED' OR descendants!='KNOWN_SET_EXITED' OR pipes!=1 OR reason IS NOT NULL))
            OR (lease='RECOVERED_BY_VERIFIED_REBOOT' AND NOT EXISTS(SELECT 1 FROM recovery r WHERE r.generation=runtime.generation AND r.new_boot<>boot))")?.exists([])?
          || db.prepare("SELECT 1 FROM request JOIN runtime USING(generation) WHERE business NOT IN ('PREPARED','RUNNING','UNKNOWN','completed','failed','interrupted')
            OR (business IN ('PREPARED','RUNNING','UNKNOWN') AND lease='CHAT_ONLY_QUIESCED')")?.exists([])? {
            return Err("账本完整性未确认".into())
        }
        let tx = db.transaction()?;
        tx.execute(
            "UPDATE request SET business='UNKNOWN' WHERE business IN ('PREPARED','RUNNING')",
            [],
        )?;
        tx.execute("UPDATE runtime SET lease='QUARANTINED', reason='HOST_LOST',root='UNKNOWN',grp='UNKNOWN',descendants='UNKNOWN' WHERE lease IN ('STARTING','HELD')",[])?;
        tx.commit()?;
        Ok(Self { db, _owner: owner })
    }

    pub fn idle(&self) -> Result<()> {
        if self.db.prepare("SELECT 1 FROM runtime WHERE lease NOT IN ('CHAT_ONLY_QUIESCED','RECOVERED_BY_VERIFIED_REBOOT')")?.exists([])? {
            return Err("聊天资源被占用或上次退出未确认".into())
        }
        Ok(())
    }

    pub fn begin(&self, boot: &str, pin: &str, scope: &str) -> Result<i64> {
        self.idle()?;
        if !super::valid_boot(boot)
            || !self
                .db
                .prepare("SELECT 1 FROM approval WHERE pin=?")?
                .exists([pin])?
        {
            return Err("缺少可信准入".into());
        }
        self.db.execute(
            "INSERT INTO runtime(boot,pin,scope) VALUES(?,?,?)",
            params![boot, pin, scope],
        )?;
        Ok(self.db.last_insert_rowid())
    }

    pub fn finish(
        &self,
        gen: i64,
        id: &str,
        thread: &str,
        turn: &str,
        status: &str,
        reply: Option<&str>,
    ) -> Result<()> {
        if !matches!(status,"completed"|"failed"|"interrupted") || self.db.execute(
            "UPDATE request SET business=?,reply=? WHERE generation=? AND id=? AND thread=? AND turn=? AND business='RUNNING' AND EXISTS(SELECT 1 FROM runtime WHERE generation=?3 AND lease='HELD')",
            params![status,reply,gen,id,thread,turn])?!=1 {return Err("终态归属错误或重复".into())}
        Ok(())
    }

    pub fn quarantine(&self, gen: i64, reason: &str) -> Result<()> {
        let tx = self.db.unchecked_transaction()?;
        quarantine_in(&tx, gen, reason)?;
        tx.commit()?;
        Ok(())
    }

    /// Commit the close evidence and the lease transition in one transaction.
    ///
    /// The lease transition is attempted with the unchanged security
    /// predicate. The candidate descendant value may only be committed when
    /// that transition affected exactly one row. Otherwise the fallback value
    /// is committed and the quarantine semantics are applied in the same
    /// transaction, so the descendant evidence and the lease always settle
    /// together and the evidence can never claim a release that did not
    /// happen.
    pub fn commit_close(&self, gen: i64, intent: &decision::CloseIntent) -> Result<bool> {
        let tx = self.db.unchecked_transaction()?;
        let affected = match intent.target {
            decision::LeaseTarget::Quiesced => tx.execute("UPDATE runtime SET lease='CHAT_ONLY_QUIESCED' WHERE generation=?1 AND lease='HELD' AND reason IS NULL AND NOT EXISTS(SELECT 1 FROM request WHERE generation=?1 AND business IN ('UNKNOWN','PREPARED','RUNNING'))",[gen])?,
            decision::LeaseTarget::Quarantined => 0,
        };
        let landed = decision::transition_landed(affected);
        let descendants = if landed {
            intent.descendants
        } else {
            intent.fallback_descendants
        };
        tx.execute(
            "UPDATE runtime SET root=?,grp=?,descendants=?,pipes=? WHERE generation=?",
            params![
                intent.root.as_str(),
                intent.group.as_str(),
                descendants.as_str(),
                intent.pipes,
                gen
            ],
        )?;
        if !landed {
            quarantine_in(&tx, gen, intent.reason.as_str())?;
        }
        tx.commit()?;
        Ok(landed)
    }

    // Called only after re-opening (integrity + ownership checks). No signal,
    // no replay, and no transition on any historical request.
    pub fn reconcile(&mut self, boot: &str, pin: &str, scope: &str) -> Result<()> {
        if !super::valid_boot(boot) {
            return Err("无法核验系统代次".into());
        }
        let tx = self.db.transaction()?;
        let (gen,old):(i64,String)=tx.query_row("SELECT generation,boot FROM runtime WHERE lease='QUARANTINED' AND pin=? AND scope=? AND pin=(SELECT pin FROM approval WHERE id=1)",params![pin,scope],|r|Ok((r.get(0)?,r.get(1)?)))?;
        if !super::valid_boot(&old) || old.eq_ignore_ascii_case(boot) {
            return Err("未核验到新的系统代次".into());
        }
        tx.execute("INSERT INTO recovery VALUES(?,?)", params![gen, boot])?;
        tx.execute(
            "UPDATE runtime SET lease='RECOVERED_BY_VERIFIED_REBOOT' WHERE generation=?",
            [gen],
        )?;
        tx.commit()?;
        Ok(())
    }
}

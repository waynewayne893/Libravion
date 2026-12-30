//! Durable SQLite receipt ledger keyed by repository, environment, and native
//! task ID. Enforces write-ahead persistence, restart recovery, and anti-resubmit
//! locking when submission outcome is unknown.

use super::model::{
    CloudError, CloudErrorKind, CloudProvider, CloudReceipt, EvidenceSource, ReceiptFilter,
    ReceiptStatus, ReconcileResolution,
};
use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use std::path::Path;
use std::time::Duration;

const SCHEMA_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS cloud_receipts (
    receipt_id TEXT PRIMARY KEY,
    idempotency_key TEXT NOT NULL,
    provider TEXT NOT NULL,
    project_id INTEGER,
    repository TEXT NOT NULL,
    environment TEXT NOT NULL,
    native_task_id TEXT,
    workflow_or_target TEXT NOT NULL,
    branch TEXT NOT NULL,
    commit_sha TEXT,
    pr_number INTEGER,
    status TEXT NOT NULL,
    status_detail TEXT NOT NULL,
    evidence_source TEXT NOT NULL,
    web_url TEXT,
    billable_authorized INTEGER NOT NULL DEFAULT 0,
    resubmit_blocked INTEGER NOT NULL DEFAULT 0,
    recovered_after_exit INTEGER NOT NULL DEFAULT 0,
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    last_queried_at_ms INTEGER,
    UNIQUE(provider, repository, environment, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_cloud_receipts_repo_env
    ON cloud_receipts(repository, environment, updated_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_cloud_receipts_native_task
    ON cloud_receipts(native_task_id);
CREATE INDEX IF NOT EXISTS idx_cloud_receipts_status
    ON cloud_receipts(status, resubmit_blocked);
"#;

pub struct ReceiptStore {
    conn: Connection,
}

impl ReceiptStore {
    pub fn open(path: &Path) -> Result<Self, CloudError> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|err| {
                CloudError::new(
                    CloudErrorKind::StorageError,
                    format!("无法创建回执目录: {err}"),
                )
            })?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(parent, std::fs::Permissions::from_mode(0o700));
            }
        }
        let conn = Connection::open(path).map_err(storage_err)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
        }
        let store = Self { conn };
        store.init()?;
        Ok(store)
    }

    #[cfg(test)]
    #[allow(dead_code)]
    pub fn open_in_memory() -> Result<Self, CloudError> {
        let conn = Connection::open_in_memory().map_err(storage_err)?;
        let store = Self { conn };
        store.init()?;
        Ok(store)
    }

    fn init(&self) -> Result<(), CloudError> {
        self.conn
            .busy_timeout(Duration::from_millis(5000))
            .map_err(storage_err)?;
        let _ = self.conn.pragma_update(None, "journal_mode", "WAL");
        self.conn
            .pragma_update(None, "synchronous", "FULL")
            .map_err(storage_err)?;
        self.conn.execute_batch(SCHEMA_SQL).map_err(storage_err)?;
        Ok(())
    }

    /// Atomically transitions any receipt left in `submitting` (e.g., process
    /// crashed or app exited mid-flight) to `submission_outcome_unknown` and
    /// locks resubmission until reconciled against remote state.
    pub fn recover_inflight_on_startup(&mut self, now_ms: i64) -> Result<usize, CloudError> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(storage_err)?;
        let updated = tx
            .execute(
                "UPDATE cloud_receipts
                 SET status = 'submission_outcome_unknown',
                     status_detail = '应用在上次提交期间退出，远端结果未知。已阻止自动重发，请先按仓库、环境或原生任务 ID 核对远端状态。',
                     resubmit_blocked = 1,
                     recovered_after_exit = 1,
                     updated_at_ms = ?1
                 WHERE status = 'submitting'",
                params![now_ms],
            )
            .map_err(storage_err)?;
        tx.commit().map_err(storage_err)?;
        Ok(updated)
    }

    /// Write-ahead submission admission: fails closed if either the exact
    /// idempotency key is active/unknown or any unresolved submission exists
    /// for the same `(provider, repository, environment, workflow_or_target)`.
    pub fn begin_submission(&mut self, receipt: &CloudReceipt) -> Result<(), CloudError> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(storage_err)?;

        let existing_same_key: Option<(String, String, i64)> = tx
            .query_row(
                "SELECT receipt_id, status, resubmit_blocked
                 FROM cloud_receipts
                 WHERE provider = ?1 AND repository = ?2 AND environment = ?3 AND idempotency_key = ?4",
                params![
                    receipt.provider.as_str(),
                    receipt.repository,
                    receipt.environment,
                    receipt.idempotency_key
                ],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(storage_err)?;

        if let Some((existing_id, status_raw, blocked_flag)) = existing_same_key {
            let status = ReceiptStatus::from_db(&status_raw)
                .map_err(|msg| CloudError::new(CloudErrorKind::StorageError, msg))?;
            if status.blocks_same_key_resubmit() || blocked_flag != 0 {
                return Err(CloudError::new(
                    CloudErrorKind::ResubmitBlocked,
                    format!(
                        "已存在相同幂等键的回执 ({existing_id})，状态为 {}。已阻止重发，请先核对远端状态。",
                        status.as_str()
                    ),
                )
                .with_receipt(existing_id, true));
            }
            return Err(CloudError::new(
                CloudErrorKind::ResubmitBlocked,
                format!(
                    "该幂等键已绑定历史回执 ({existing_id})，状态为 {}。如需发起新任务，请核对后生成新的幂等键。",
                    status.as_str()
                ),
            )
            .with_receipt(existing_id, false));
        }

        let unresolved_target: Option<(String, String)> = tx
            .query_row(
                "SELECT receipt_id, status
                 FROM cloud_receipts
                 WHERE provider = ?1
                   AND repository = ?2
                   AND environment = ?3
                   AND workflow_or_target = ?4
                   AND (status IN ('submitting', 'submission_outcome_unknown') OR resubmit_blocked = 1)
                 ORDER BY updated_at_ms DESC
                 LIMIT 1",
                params![
                    receipt.provider.as_str(),
                    receipt.repository,
                    receipt.environment,
                    receipt.workflow_or_target
                ],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(storage_err)?;

        if let Some((existing_id, status_raw)) = unresolved_target {
            return Err(CloudError::new(
                CloudErrorKind::ResubmitBlocked,
                format!(
                    "目标 {} 在 {} / {} 存在未决回执 ({existing_id}, 状态: {status_raw})。在核对远端结果并解锁前，已阻止再次提交。",
                    receipt.workflow_or_target, receipt.repository, receipt.environment
                ),
            )
            .with_receipt(existing_id, true));
        }

        tx.execute(
            "INSERT INTO cloud_receipts (
                receipt_id, idempotency_key, provider, project_id, repository, environment,
                native_task_id, workflow_or_target, branch, commit_sha, pr_number,
                status, status_detail, evidence_source, web_url,
                billable_authorized, resubmit_blocked, recovered_after_exit,
                created_at_ms, updated_at_ms, last_queried_at_ms
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6,
                ?7, ?8, ?9, ?10, ?11,
                ?12, ?13, ?14, ?15,
                ?16, ?17, ?18,
                ?19, ?20, ?21
            )",
            params![
                receipt.receipt_id,
                receipt.idempotency_key,
                receipt.provider.as_str(),
                receipt.project_id,
                receipt.repository,
                receipt.environment,
                receipt.native_task_id,
                receipt.workflow_or_target,
                receipt.branch,
                receipt.commit_sha,
                receipt.pr_number.map(|n| n as i64),
                receipt.status.as_str(),
                receipt.status_detail,
                evidence_to_db(receipt.evidence_source),
                receipt.web_url,
                i64::from(receipt.billable_authorized),
                i64::from(receipt.resubmit_blocked),
                i64::from(receipt.recovered_after_exit),
                receipt.created_at_ms,
                receipt.updated_at_ms,
                receipt.last_queried_at_ms,
            ],
        )
        .map_err(storage_err)?;

        tx.commit().map_err(storage_err)?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn update_after_submission(
        &mut self,
        receipt_id: &str,
        status: ReceiptStatus,
        status_detail: &str,
        native_task_id: Option<&str>,
        web_url: Option<&str>,
        commit_sha: Option<&str>,
        evidence_source: EvidenceSource,
        resubmit_blocked: bool,
        now_ms: i64,
    ) -> Result<CloudReceipt, CloudError> {
        self.conn
            .execute(
                "UPDATE cloud_receipts
                 SET status = ?1,
                     status_detail = ?2,
                     native_task_id = COALESCE(?3, native_task_id),
                     web_url = COALESCE(?4, web_url),
                     commit_sha = COALESCE(?5, commit_sha),
                     evidence_source = ?6,
                     resubmit_blocked = ?7,
                     updated_at_ms = ?8,
                     last_queried_at_ms = CASE WHEN ?3 IS NOT NULL THEN ?8 ELSE last_queried_at_ms END
                 WHERE receipt_id = ?9",
                params![
                    status.as_str(),
                    status_detail,
                    native_task_id,
                    web_url,
                    commit_sha,
                    evidence_to_db(evidence_source),
                    i64::from(resubmit_blocked),
                    now_ms,
                    receipt_id,
                ],
            )
            .map_err(storage_err)?;
        self.get_receipt(receipt_id)?.ok_or_else(|| {
            CloudError::new(
                CloudErrorKind::StorageError,
                format!("更新后未找到回执: {receipt_id}"),
            )
        })
    }

    /// Saves or refreshes an observed/manual receipt (used for read-only remote
    /// queries and native CLI task IDs obtained from Codex Cloud / Antigravity Remote).
    pub fn upsert_receipt(&mut self, receipt: &CloudReceipt) -> Result<CloudReceipt, CloudError> {
        self.conn
            .execute(
                "INSERT INTO cloud_receipts (
                    receipt_id, idempotency_key, provider, project_id, repository, environment,
                    native_task_id, workflow_or_target, branch, commit_sha, pr_number,
                    status, status_detail, evidence_source, web_url,
                    billable_authorized, resubmit_blocked, recovered_after_exit,
                    created_at_ms, updated_at_ms, last_queried_at_ms
                ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6,
                    ?7, ?8, ?9, ?10, ?11,
                    ?12, ?13, ?14, ?15,
                    ?16, ?17, ?18,
                    ?19, ?20, ?21
                )
                ON CONFLICT(provider, repository, environment, idempotency_key) DO UPDATE SET
                    native_task_id = COALESCE(excluded.native_task_id, cloud_receipts.native_task_id),
                    commit_sha = COALESCE(excluded.commit_sha, cloud_receipts.commit_sha),
                    pr_number = COALESCE(excluded.pr_number, cloud_receipts.pr_number),
                    status = excluded.status,
                    status_detail = excluded.status_detail,
                    evidence_source = excluded.evidence_source,
                    web_url = COALESCE(excluded.web_url, cloud_receipts.web_url),
                    resubmit_blocked = excluded.resubmit_blocked,
                    updated_at_ms = excluded.updated_at_ms,
                    last_queried_at_ms = COALESCE(excluded.last_queried_at_ms, cloud_receipts.last_queried_at_ms)",
                params![
                    receipt.receipt_id,
                    receipt.idempotency_key,
                    receipt.provider.as_str(),
                    receipt.project_id,
                    receipt.repository,
                    receipt.environment,
                    receipt.native_task_id,
                    receipt.workflow_or_target,
                    receipt.branch,
                    receipt.commit_sha,
                    receipt.pr_number.map(|n| n as i64),
                    receipt.status.as_str(),
                    receipt.status_detail,
                    evidence_to_db(receipt.evidence_source),
                    receipt.web_url,
                    i64::from(receipt.billable_authorized),
                    i64::from(receipt.resubmit_blocked),
                    i64::from(receipt.recovered_after_exit),
                    receipt.created_at_ms,
                    receipt.updated_at_ms,
                    receipt.last_queried_at_ms,
                ],
            )
            .map_err(storage_err)?;
        self.conn
            .query_row(
                "SELECT * FROM cloud_receipts WHERE provider = ?1 AND repository = ?2 AND environment = ?3 AND idempotency_key = ?4",
                params![
                    receipt.provider.as_str(),
                    receipt.repository,
                    receipt.environment,
                    receipt.idempotency_key
                ],
                row_to_receipt,
            )
            .map_err(storage_err)
    }

    pub fn reconcile_receipt(
        &mut self,
        receipt_id: &str,
        native_task_id: Option<&str>,
        resolution: ReconcileResolution,
        note: Option<&str>,
        evidence_source: EvidenceSource,
        now_ms: i64,
    ) -> Result<CloudReceipt, CloudError> {
        let existing = self.get_receipt(receipt_id)?.ok_or_else(|| {
            CloudError::new(
                CloudErrorKind::InvalidInput,
                format!("未找到回执: {receipt_id}"),
            )
        })?;
        let (status, default_detail, blocked) = match resolution {
            ReconcileResolution::Accepted => (ReceiptStatus::Accepted, "已人工/远端核对：任务已被远端受理。", false),
            ReconcileResolution::Running => (ReceiptStatus::Running, "已人工/远端核对：任务正在运行。", false),
            ReconcileResolution::Succeeded => (ReceiptStatus::Succeeded, "已人工/远端核对：任务已成功完成。", false),
            ReconcileResolution::Failed => (ReceiptStatus::Failed, "已人工/远端核对：任务执行失败。", false),
            ReconcileResolution::PermissionDenied => (
                ReceiptStatus::PermissionDenied,
                "已核对：远端返回权限不足，需授权或调整仓库权限。",
                false,
            ),
            ReconcileResolution::Cancelled => (ReceiptStatus::Cancelled, "已核对：任务已取消或确认未执行。", false),
            ReconcileResolution::ConfirmedNotSubmitted => (
                ReceiptStatus::Cancelled,
                "已人工确认远端未收到该提交，解除重发锁定。",
                false,
            ),
        };
        let detail = note
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| format!("{default_detail} 备注: {s}"))
            .unwrap_or_else(|| default_detail.to_owned());
        let final_native_id = native_task_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or(existing.native_task_id.as_deref());
        self.conn
            .execute(
                "UPDATE cloud_receipts
                 SET native_task_id = ?1,
                     status = ?2,
                     status_detail = ?3,
                     evidence_source = ?4,
                     resubmit_blocked = ?5,
                     updated_at_ms = ?6,
                     last_queried_at_ms = ?6
                 WHERE receipt_id = ?7",
                params![
                    final_native_id,
                    status.as_str(),
                    detail,
                    evidence_to_db(evidence_source),
                    i64::from(blocked),
                    now_ms,
                    receipt_id,
                ],
            )
            .map_err(storage_err)?;
        self.get_receipt(receipt_id)?.ok_or_else(|| {
            CloudError::new(
                CloudErrorKind::StorageError,
                format!("核对后未找到回执: {receipt_id}"),
            )
        })
    }

    pub fn get_receipt(&self, receipt_id: &str) -> Result<Option<CloudReceipt>, CloudError> {
        self.conn
            .query_row(
                "SELECT * FROM cloud_receipts WHERE receipt_id = ?1",
                params![receipt_id],
                row_to_receipt,
            )
            .optional()
            .map_err(storage_err)
    }

    pub fn query_receipts(&self, filter: &ReceiptFilter) -> Result<Vec<CloudReceipt>, CloudError> {
        let mut sql = String::from("SELECT * FROM cloud_receipts WHERE 1=1");
        let mut values: Vec<rusqlite::types::Value> = Vec::new();
        if let Some(repo) = filter.repository.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            sql.push_str(" AND LOWER(repository) = LOWER(?)");
            values.push(repo.to_owned().into());
        }
        if let Some(env) = filter.environment.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            sql.push_str(" AND environment = ?");
            values.push(env.to_owned().into());
        }
        if let Some(task_id) = filter.native_task_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            sql.push_str(" AND native_task_id = ?");
            values.push(task_id.to_owned().into());
        }
        if let Some(provider) = filter.provider {
            sql.push_str(" AND provider = ?");
            values.push(provider.as_str().to_owned().into());
        }
        if filter.only_blocked {
            sql.push_str(" AND (resubmit_blocked = 1 OR status IN ('submitting', 'submission_outcome_unknown'))");
        }
        sql.push_str(" ORDER BY updated_at_ms DESC LIMIT 200");

        let mut stmt = self.conn.prepare(&sql).map_err(storage_err)?;
        let rows = stmt
            .query_map(rusqlite::params_from_iter(values), row_to_receipt)
            .map_err(storage_err)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(storage_err)?);
        }
        Ok(out)
    }
}

fn storage_err(err: rusqlite::Error) -> CloudError {
    CloudError::new(
        CloudErrorKind::StorageError,
        format!("回执存储操作失败: {err}"),
    )
}

fn evidence_to_db(source: EvidenceSource) -> &'static str {
    match source {
        EvidenceSource::LiveRemote => "live_remote",
        EvidenceSource::Synthetic => "synthetic",
        EvidenceSource::LocalReceiptStore => "local_receipt_store",
    }
}

fn evidence_from_db(value: &str) -> Result<EvidenceSource, rusqlite::Error> {
    match value {
        "live_remote" => Ok(EvidenceSource::LiveRemote),
        "synthetic" => Ok(EvidenceSource::Synthetic),
        "local_receipt_store" => Ok(EvidenceSource::LocalReceiptStore),
        other => Err(rusqlite::Error::FromSqlConversionFailure(
            0,
            rusqlite::types::Type::Text,
            format!("unknown evidence_source: {other}").into(),
        )),
    }
}

fn provider_from_db(value: &str) -> Result<CloudProvider, rusqlite::Error> {
    match value {
        "codex-cloud" => Ok(CloudProvider::CodexCloud),
        "antigravity-remote" => Ok(CloudProvider::AntigravityRemote),
        "github-codespaces" => Ok(CloudProvider::GithubCodespaces),
        "github-actions" => Ok(CloudProvider::GithubActions),
        other => Err(rusqlite::Error::FromSqlConversionFailure(
            0,
            rusqlite::types::Type::Text,
            format!("unknown provider: {other}").into(),
        )),
    }
}

fn row_to_receipt(row: &Row<'_>) -> rusqlite::Result<CloudReceipt> {
    let provider_raw: String = row.get("provider")?;
    let status_raw: String = row.get("status")?;
    let evidence_raw: String = row.get("evidence_source")?;
    let pr_number: Option<i64> = row.get("pr_number")?;
    let billable: i64 = row.get("billable_authorized")?;
    let blocked: i64 = row.get("resubmit_blocked")?;
    let recovered: i64 = row.get("recovered_after_exit")?;
    Ok(CloudReceipt {
        receipt_id: row.get("receipt_id")?,
        idempotency_key: row.get("idempotency_key")?,
        provider: provider_from_db(&provider_raw)?,
        project_id: row.get("project_id")?,
        repository: row.get("repository")?,
        environment: row.get("environment")?,
        native_task_id: row.get("native_task_id")?,
        workflow_or_target: row.get("workflow_or_target")?,
        branch: row.get("branch")?,
        commit_sha: row.get("commit_sha")?,
        pr_number: pr_number.and_then(|n| u64::try_from(n).ok()),
        status: ReceiptStatus::from_db(&status_raw).map_err(|e| {
            rusqlite::Error::FromSqlConversionFailure(
                0,
                rusqlite::types::Type::Text,
                e.into(),
            )
        })?,
        status_detail: row.get("status_detail")?,
        evidence_source: evidence_from_db(&evidence_raw)?,
        web_url: row.get("web_url")?,
        billable_authorized: billable != 0,
        resubmit_blocked: blocked != 0,
        recovered_after_exit: recovered != 0,
        created_at_ms: row.get("created_at_ms")?,
        updated_at_ms: row.get("updated_at_ms")?,
        last_queried_at_ms: row.get("last_queried_at_ms")?,
    })
}

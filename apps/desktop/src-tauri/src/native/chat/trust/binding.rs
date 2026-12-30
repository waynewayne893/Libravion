//! Local preferences are not launch permissions. An unavailable explicit
//! binding must never silently switch to a different vendor installation.
use super::*;
use rusqlite::{params, Connection, OptionalExtension};

#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub(crate) enum Selection {
    #[default]
    Bundled,
    Bound {
        path: PathBuf,
        version: String,
        fingerprint: String,
    },
    Invalid,
}

impl Selection {
    pub(crate) fn restore(db: &Connection) -> Self {
        let result = db
            .query_row(
                "SELECT path,version,fingerprint FROM local_cli_bindings WHERE agent='codex'",
                [],
                |row| {
                    Ok(Self::Bound {
                        path: PathBuf::from(row.get::<_, String>(0)?),
                        version: row.get(1)?,
                        fingerprint: row.get(2)?,
                    })
                },
            )
            .optional();
        match result {
            Ok(Some(found)) if found.root().is_ok() => found,
            Ok(None) => Self::Bundled,
            _ => Self::Invalid,
        }
    }

    pub(crate) fn select(path: &Path) -> Result<Self> {
        let root = release::approved_root(path).ok_or("不支持此路径")?;
        let (exe, pin, _) = inspect(root)?;
        if path.as_os_str() != exe.as_os_str() {
            return Err("选择已改变".into());
        }
        Self::from_pin(root, pin)
    }

    fn from_pin(root: &Path, pin: String) -> Result<Self> {
        let (release, _) = release::policy(root).ok_or("不支持此来源")?;
        Ok(Self::Bound {
            path: root.join(EXPECTED_MAIN_REL_PATH),
            version: release.version.into(),
            fingerprint: hex(&Sha256::digest(pin.as_bytes())),
        })
    }

    pub(crate) fn save(&self, db: &Connection) -> Result<()> {
        let Self::Bound {
            path,
            version,
            fingerprint,
        } = self
        else {
            return Err("未核验".into());
        };
        self.root()?;
        db.execute(
            "INSERT INTO local_cli_bindings(agent,path,version,fingerprint)
             VALUES ('codex',?1,?2,?3) ON CONFLICT(agent) DO UPDATE SET
             path=excluded.path,version=excluded.version,fingerprint=excluded.fingerprint",
            params![path.to_str().ok_or("无效路径")?, version, fingerprint],
        )?;
        Ok(())
    }

    fn root(&self) -> Result<&Path> {
        match self {
            Self::Bundled => Ok(Path::new(INSTALL)),
            Self::Invalid => Err("请重新选择已核验的 CLI".into()),
            Self::Bound {
                path,
                version,
                fingerprint,
            } => {
                let root = release::approved_root(path).ok_or("无法识别已选择的位置")?;
                let (release, _) = release::policy(root).ok_or("版本未审核")?;
                if version != release.version
                    || fingerprint.len() != 64
                    || !fingerprint
                        .bytes()
                        .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
                {
                    return Err("已保存的选择不可用".into());
                }
                Ok(root)
            }
        }
    }

    pub(crate) fn inspect(&self) -> Result<(PathBuf, String)> {
        let root = self.root()?;
        let (exe, pin, _) = inspect(root)?;
        self.verify_pin(&pin)?;
        Ok((exe, pin))
    }

    fn verify_pin(&self, pin: &str) -> Result<()> {
        self.root()?;
        if let Self::Bound { fingerprint, .. } = self {
            if *fingerprint != hex(&Sha256::digest(pin.as_bytes())) {
                return Err("文件或签名已变化，请重新选择并核验".into());
            }
        }
        Ok(())
    }

    pub(crate) fn is_default(&self) -> bool {
        matches!(self, Self::Bundled)
    }

    /// Display-only runtime identity for quota evidence. Re-verifies the
    /// pinned release/binding before returning a version or fingerprint; a
    /// missing, changed or invalid release returns `None` instead of inventing
    /// one. This never grants a launch or a send.
    pub(crate) fn identity_evidence(&self) -> Option<(String, Option<String>)> {
        match self {
            Self::Bundled => {
                let (_, pin) = self.inspect().ok()?;
                Some((
                    EXPECTED_VERSION.to_owned(),
                    Some(hex(&Sha256::digest(pin.as_bytes()))),
                ))
            }
            Self::Bound { version, fingerprint, .. } => {
                self.inspect().ok()?;
                Some((version.clone(), Some(fingerprint.clone())))
            }
            Self::Invalid => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restart_rechecks_version_location_and_identity_without_opening_a_provider() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let file = tmp.path().join("binding.db");
        let db = Connection::open(&file)?;
        db.execute_batch("CREATE TABLE projects(id INTEGER PRIMARY KEY);")?;
        db.execute_batch(include_str!("../../../personal_v12.sql"))?;
        assert_eq!(Selection::restore(&db), Selection::Bundled);
        let choice = Selection::from_pin(Path::new(INSTALL), "release A".into())?;
        choice.save(&db)?;
        drop(db);
        let db = Connection::open(file)?;
        let saved = Selection::restore(&db);
        assert_eq!(saved, choice);
        saved.verify_pin("release A")?;
        assert!(saved.verify_pin("replacement").is_err());
        for invalid in [
            "version='0.180.0'",
            "path='/tmp/bin/codex'",
            "path='/bin/sh'",
        ] {
            db.execute(&format!("UPDATE local_cli_bindings SET {invalid}"), [])?;
            let rejected = Selection::restore(&db);
            assert_eq!(rejected, Selection::Invalid);
            assert!(rejected.inspect().is_err());
            choice.save(&db)?;
        }
        db.execute("DROP TABLE local_cli_bindings", [])?;
        assert_eq!(Selection::restore(&db), Selection::Invalid);
        Ok(())
    }
}

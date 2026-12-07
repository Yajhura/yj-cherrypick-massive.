//! A persisted list of finished cherry-pick runs (one per session or queue target).
//! The list is a convenience: an unreadable file reads as empty and a failed write
//! never stops a run.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::cherry_pick::{PickStatus, Session, SessionState};
use crate::error::AppResult;

/// File name of the history, next to `session.json` in the app data folder.
pub const FILE_NAME: &str = "history.json";
/// Older records are dropped beyond this many.
pub const MAX_RECORDS: usize = 200;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum RunOutcome {
    Pushed,
    NothingToPush,
    PushFailed,
    Aborted,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunCommit {
    pub hash: String,
    pub subject: String,
    pub author: String,
    pub status: PickStatus,
    pub new_hash: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunRecord {
    pub id: String,
    /// RFC 3339 local time with offset.
    pub finished_at: String,
    pub repo: String,
    pub target: String,
    pub branch: String,
    pub outcome: RunOutcome,
    pub push_error: Option<String>,
    pub commits: Vec<RunCommit>,
}

impl RunRecord {
    pub fn count(&self, status: PickStatus) -> usize {
        self.commits.iter().filter(|c| c.status == status).count()
    }

    pub fn applied(&self) -> usize {
        self.count(PickStatus::Applied)
    }

    pub fn empty(&self) -> usize {
        self.count(PickStatus::Empty)
    }

    pub fn skipped(&self) -> usize {
        self.count(PickStatus::Skipped)
    }

    /// The record of a session that reached an end state; `None` while it still runs.
    pub fn of(session: &Session, id: &str) -> Option<Self> {
        let (outcome, push_error) = match &session.state {
            SessionState::Aborted => (RunOutcome::Aborted, None),
            SessionState::Completed { nothing_applied: true, .. } => (RunOutcome::NothingToPush, None),
            SessionState::Completed { push_error: Some(e), .. } => (RunOutcome::PushFailed, Some(e.clone())),
            SessionState::Completed { .. } => (RunOutcome::Pushed, None),
            _ => return None,
        };
        Some(Self {
            id: id.to_string(),
            finished_at: chrono::Local::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, false),
            repo: session.repo.clone(),
            target: session.target.clone(),
            branch: session.branch.clone(),
            outcome,
            push_error,
            commits: session
                .items
                .iter()
                .map(|i| RunCommit {
                    hash: i.hash.clone(),
                    subject: i.subject.clone(),
                    author: i.author.clone(),
                    status: i.status,
                    new_hash: i.new_hash.clone(),
                })
                .collect(),
        })
    }
}

/// The history file, newest record first.
pub struct RunHistoryStore {
    path: PathBuf,
}

impl RunHistoryStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    /// The history kept in the same folder as `session`.
    pub fn beside(session: &Path) -> Self {
        Self::new(session.with_file_name(FILE_NAME))
    }

    /// Newest first. A missing or unreadable file is an empty history.
    pub fn list(&self) -> Vec<RunRecord> {
        fs::read_to_string(&self.path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    /// Adds a record as the newest one. A record with the same id is replaced, so a
    /// run that changes outcome (a retried push, an abort after a failed push) stays one record.
    pub fn append(&self, record: RunRecord) -> AppResult<()> {
        let mut records = self.list();
        records.retain(|r| r.id != record.id);
        records.insert(0, record);
        records.truncate(MAX_RECORDS);
        self.write(&records)
    }

    pub fn remove(&self, id: &str) -> AppResult<()> {
        let mut records = self.list();
        let before = records.len();
        records.retain(|r| r.id != id);
        if records.len() == before {
            return Ok(());
        }
        self.write(&records)
    }

    pub fn clear(&self) -> AppResult<()> {
        match fs::remove_file(&self.path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
            _ => Ok(()),
        }
    }

    fn write(&self, records: &[RunRecord]) -> AppResult<()> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)?;
        }
        // Write then rename so a crash never leaves a half-written history.
        let tmp = self.path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_string_pretty(records)?)?;
        if let Err(e) = fs::rename(&tmp, &self.path) {
            let _ = fs::remove_file(&tmp);
            return Err(e.into());
        }
        Ok(())
    }
}

use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::error::AppResult;

const MAX_RECENTS: usize = 10;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub recent_repos: Vec<String>,
    pub ticket_pattern: String,
    pub branch_template: String,
    /// Command used to open a worktree in the editor, e.g. `code`.
    pub editor_command: String,
    /// UI language: `auto` (follow the OS), `en` or `es`.
    pub language: String,
    /// Branch the Files tab opens on.
    pub explorer_branch: String,
    /// Diffs hide changes made only of a CR at the end of a line (CRLF/LF).
    pub ignore_cr_at_eol: bool,
    /// Repository tabs left open, in tab order; reopened on startup.
    pub open_repos: Vec<String>,
    /// The tab that was active, one of `open_repos`.
    pub active_repo: Option<String>,
}

const DEFAULT_TEMPLATE: &str = "cherry-pick/{target}/{date}-{time}";
const OLD_DEFAULT_TEMPLATE: &str = "cherry-pick/{target}/{date}";

impl Default for Settings {
    fn default() -> Self {
        Self {
            recent_repos: Vec::new(),
            ticket_pattern: r"[A-Z]+-\d+".to_string(),
            branch_template: DEFAULT_TEMPLATE.to_string(),
            editor_command: "code".to_string(),
            language: "auto".to_string(),
            explorer_branch: "origin/develop".to_string(),
            ignore_cr_at_eol: true,
            open_repos: Vec::new(),
            active_repo: None,
        }
    }
}

impl Settings {
    /// Moves `repo` to the front of the recent list, without duplicates.
    pub fn add_recent(&mut self, repo: &str) {
        self.recent_repos.retain(|r| !r.eq_ignore_ascii_case(repo));
        self.recent_repos.insert(0, repo.to_string());
        self.recent_repos.truncate(MAX_RECENTS);
    }

    /// Stores the open tabs once each; an active repo that is not open is dropped.
    pub fn set_open_repos(&mut self, repos: &[String], active: Option<&str>) {
        let mut open: Vec<String> = Vec::new();
        for repo in repos {
            if !open.iter().any(|r| same_path(r, repo)) {
                open.push(repo.clone());
            }
        }
        self.active_repo = active.and_then(|a| open.iter().find(|r| same_path(r, a)).cloned());
        self.open_repos = open;
    }
}

/// Windows paths: case-insensitive, either separator, no trailing separator.
fn same_path(a: &str, b: &str) -> bool {
    let norm = |p: &str| p.replace('\\', "/").trim_end_matches('/').to_lowercase();
    norm(a) == norm(b)
}

pub struct SettingsStore {
    path: PathBuf,
}

impl SettingsStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    /// Missing or unreadable settings fall back to defaults.
    pub fn load(&self) -> Settings {
        let mut settings: Settings = fs::read_to_string(&self.path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        // Saving settings stores the template too, so the old default would never get `{time}`.
        if settings.branch_template == OLD_DEFAULT_TEMPLATE {
            settings.branch_template = DEFAULT_TEMPLATE.to_string();
        }
        settings
    }

    pub fn save(&self, settings: &Settings) -> AppResult<()> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&self.path, serde_json::to_string_pretty(settings)?)?;
        Ok(())
    }
}

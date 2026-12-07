# Backlog

Proposed features, not started. Each one gets its own `odd/tasks/<feature>.md` when it is picked up.
Source: conversation of 2026-10-28 after 1.1.0 ("okey anotalos como features").

## Daily workflow
1. **Create the PR from the app.** A "Create PR" button in the run summary (`az repos pr create` for Azure DevOps or `gh pr create` for GitHub), with title and description built from the tickets and the applied commits. Open question: which git host the team uses.
2. **Conflict preview before starting.** Simulate the cherry-pick without applying it and list which commits will conflict and in which files, so they can be reordered or removed first.
3. **Dependencies between commits.** Warn when a selected commit changes lines introduced by an unselected commit (the usual cause of conflicts when a fix is picked without its earlier change).
4. **Run again from the Runs tab.** "Run again on another branch" loads the same commits for a new target (the same fix to release/1, release/2, ...).

## Robustness
5. **Clean orphan worktrees.** Worktrees left in `%APPDATA%` by a run interrupted by a crash: a button in Settings or an automatic cleanup on start.
6. **Known gaps from 1.1.0:**
   - A queue target that fails before its session starts writes no record in Runs.
   - `open_repo` and `set_open_repos` both read-modify-write `settings.json` (small race).
   - Import choices has no byte-size cap on the file; all-digit hashes lose leading zeros in Excel; votes are keyed by file name; one `rev-parse` per hash is slow on thousands of rows.

## Distribution
7. **Auto-update and a signed installer.** Needs the releases repository and a signing key.

## Quality of life
8. **Saved selection templates.** Save filters and selection under a name and restore them.
9. **Notes per commit in a session.** Notes that travel to the Excel export and the PR description.
10. **Shortcut panel.** `?` lists every keyboard shortcut.

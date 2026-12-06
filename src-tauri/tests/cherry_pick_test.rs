mod common;

use std::fs;
use std::path::Path;

use cherrypick_masive_lib::cherry_pick::{
    abort, continue_pick, dismiss, existing_branches, retry_push, skip, start, PickStatus, Session, SessionState, SessionStore,
    StartRequest,
};
use cherrypick_masive_lib::git::Git;
use common::Fixture;

const DATE: &str = "2026-02-01T10:00:00";

/// `develop` has three independent commits; `release` (pushed) only has `main`.
struct Setup {
    f: Fixture,
    c1: String,
    c2: String,
    c3: String,
}

fn setup() -> Setup {
    let f = Fixture::new();
    f.new_branch("develop", "main");
    let c1 = f.commit("a.txt", "a\n", "JIRA-1 add a", "Ana", "2026-02-01T10:00:00");
    let c2 = f.commit("b.txt", "b\n", "JIRA-2 add b", "Ana", "2026-02-02T10:00:00");
    let c3 = f.commit("c.txt", "c\n", "JIRA-3 add c", "Ana", "2026-02-03T10:00:00");
    f.new_branch("release", "main");
    f.git(&["push", "-q", "origin", "release"]);
    Setup { f, c1, c2, c3 }
}

fn store(f: &Fixture) -> SessionStore {
    SessionStore::new(f.session_file())
}

fn request(f: &Fixture, hashes: &[&String]) -> StartRequest {
    StartRequest {
        repo: f.repo_str(),
        target: "origin/release".into(),
        branch: "cherry-pick/release/test".into(),
        hashes: hashes.iter().map(|h| h.to_string()).collect(),
    }
}

fn statuses(s: &Session) -> Vec<PickStatus> {
    s.items.iter().map(|i| i.status).collect()
}

fn assert_pushed(s: &Session) {
    assert_eq!(
        s.state,
        SessionState::Completed { pushed: true, push_error: None, nothing_applied: false }
    );
}

#[test]
fn applies_commits_oldest_first_with_trailer_pushes_and_keeps_working_copy() {
    let Setup { f, c1, c2, c3 } = setup();
    // Local work in progress must survive the whole run.
    f.checkout("develop");
    fs::write(f.repo.join("a.txt"), "dirty\n").unwrap();

    let s = start(&store(&f), &f.worktrees(), request(&f, &[&c3, &c1, &c2])).unwrap();

    assert_pushed(&s);
    assert_eq!(statuses(&s), [PickStatus::Applied; 3]);
    let hashes: Vec<&str> = s.items.iter().map(|i| i.hash.as_str()).collect();
    assert_eq!(hashes, [c1.as_str(), c2.as_str(), c3.as_str()]);
    assert_eq!(
        f.remote_log("cherry-pick/release/test"),
        ["JIRA-3 add c", "JIRA-2 add b", "JIRA-1 add a", "initial commit"]
    );
    let body = common::git(&f.remote, &["log", "-1", "--format=%B", "cherry-pick/release/test"]);
    assert!(body.contains(&format!("(cherry picked from commit {c3})")));

    assert!(!Path::new(&s.worktree).exists(), "worktree removed after push");
    assert_eq!(f.git(&["branch", "--show-current"]), "develop");
    assert_eq!(fs::read_to_string(f.repo.join("a.txt")).unwrap(), "dirty\n");
    assert!(s.is_finished());
}

#[test]
fn empty_commit_is_skipped_and_reported() {
    let Setup { f, c1, c2, .. } = setup();
    // release already has c1's change under another hash.
    f.git(&["cherry-pick", &c1]);
    f.git(&["push", "-q", "origin", "release"]);

    let s = start(&store(&f), &f.worktrees(), request(&f, &[&c1, &c2])).unwrap();

    assert_pushed(&s);
    assert_eq!(statuses(&s), [PickStatus::Empty, PickStatus::Applied]);
    assert_eq!(s.items[0].new_hash, None);
}

#[test]
fn nothing_applied_does_not_push_and_deletes_branch() {
    let Setup { f, c1, .. } = setup();
    f.git(&["cherry-pick", &c1]);
    f.git(&["push", "-q", "origin", "release"]);

    let s = start(&store(&f), &f.worktrees(), request(&f, &[&c1])).unwrap();

    assert_eq!(
        s.state,
        SessionState::Completed { pushed: false, push_error: None, nothing_applied: true }
    );
    assert!(f.git(&["branch", "--list", "cherry-pick/release/test"]).is_empty());
    assert!(!Path::new(&s.worktree).exists());
}

/// `release` changes a.txt so picking `develop`'s edit of a.txt conflicts.
fn conflict_setup() -> (Fixture, String, String) {
    let f = Fixture::new();
    f.commit("a.txt", "line\n", "add a", "Ana", DATE);
    f.git(&["push", "-q", "origin", "main"]);
    f.new_branch("develop", "main");
    let conflicting = f.commit("a.txt", "develop\n", "JIRA-1 edit a", "Ana", "2026-02-02T10:00:00");
    let clean = f.commit("b.txt", "b\n", "JIRA-2 add b", "Ana", "2026-02-03T10:00:00");
    f.new_branch("release", "main");
    f.commit("a.txt", "release\n", "release edit a", "Ana", "2026-02-02T11:00:00");
    f.git(&["push", "-q", "origin", "release"]);
    (f, conflicting, clean)
}

#[test]
fn conflict_pauses_and_continue_requires_resolution() {
    let (f, conflicting, clean) = conflict_setup();
    let store = store(&f);

    let s = start(&store, &f.worktrees(), request(&f, &[&conflicting, &clean])).unwrap();
    assert_eq!(s.state, SessionState::Conflict { files: vec!["a.txt".into()] });
    assert_eq!(s.current, 0);

    // Still has conflict markers.
    let err = continue_pick(&store).unwrap_err();
    assert!(err.to_string().contains("unresolved conflict markers in: a.txt"));

    // The paused session survives a restart: a fresh store reads it from disk.
    let reloaded = SessionStore::new(f.session_file()).load().unwrap().unwrap();
    assert_eq!(reloaded, s);

    fs::write(Path::new(&s.worktree).join("a.txt"), "resolved\n").unwrap();
    let s = continue_pick(&SessionStore::new(f.session_file())).unwrap();

    assert_pushed(&s);
    assert_eq!(statuses(&s), [PickStatus::Applied, PickStatus::Applied]);
    let content = common::git(&f.remote, &["show", "cherry-pick/release/test:a.txt"]);
    assert_eq!(content, "resolved");
    let body = common::git(&f.remote, &["log", "-1", "--skip=1", "--format=%B", "cherry-pick/release/test"]);
    assert!(body.contains(&format!("(cherry picked from commit {conflicting})")));
}

#[test]
fn resolving_to_target_content_counts_as_empty() {
    let (f, conflicting, clean) = conflict_setup();
    let store = store(&f);
    let s = start(&store, &f.worktrees(), request(&f, &[&conflicting, &clean])).unwrap();

    fs::write(Path::new(&s.worktree).join("a.txt"), "release\n").unwrap();
    let s = continue_pick(&store).unwrap();

    assert_pushed(&s);
    assert_eq!(statuses(&s), [PickStatus::Empty, PickStatus::Applied]);
}

#[test]
fn skip_on_conflict_continues_with_the_rest() {
    let (f, conflicting, clean) = conflict_setup();
    let store = store(&f);
    start(&store, &f.worktrees(), request(&f, &[&conflicting, &clean])).unwrap();

    let s = skip(&store).unwrap();

    assert_pushed(&s);
    assert_eq!(statuses(&s), [PickStatus::Skipped, PickStatus::Applied]);
    assert_eq!(f.remote_log("cherry-pick/release/test")[0], "JIRA-2 add b");
}

#[test]
fn abort_removes_worktree_branch_and_session() {
    let (f, conflicting, clean) = conflict_setup();
    let store = store(&f);
    let s = start(&store, &f.worktrees(), request(&f, &[&conflicting, &clean])).unwrap();

    let aborted = abort(&store).unwrap();

    assert_eq!(aborted.state, SessionState::Aborted);
    assert!(aborted.warnings.is_empty(), "{:?}", aborted.warnings);
    assert!(!Path::new(&s.worktree).exists());
    assert!(f.git(&["branch", "--list", "cherry-pick/release/test"]).is_empty());
    assert!(store.load().unwrap().is_none());
    assert!(continue_pick(&store).is_err());
}

#[test]
fn rejects_merge_commits_and_concurrent_session() {
    let (f, conflicting, clean) = conflict_setup();
    let store = store(&f);
    f.checkout("develop");
    f.git(&["merge", "-q", "--no-ff", "-m", "merge release", "release", "-X", "ours"]);
    let merge = f.git(&["rev-parse", "HEAD"]);

    let err = start(&store, &f.worktrees(), request(&f, &[&merge])).unwrap_err();
    assert!(err.to_string().contains("merge commits cannot be cherry-picked"));

    let mut bad = request(&f, &[&clean]);
    bad.branch = "bad..name".into();
    let err = start(&store, &f.worktrees(), bad).unwrap_err();
    assert_eq!(err.to_string(), "invalid branch name: 'bad..name'");

    start(&store, &f.worktrees(), request(&f, &[&conflicting])).unwrap();
    let mut other = request(&f, &[&clean]);
    other.branch = "other".into();
    let err = start(&store, &f.worktrees(), other).unwrap_err();
    assert!(err.to_string().contains("another cherry-pick session is in progress"));
}

#[test]
fn push_failure_is_reported_and_can_be_retried() {
    let Setup { f, c1, .. } = setup();
    let store = store(&f);
    // A pre-receive hook that rejects every push.
    let hook = f.remote.join("hooks").join("pre-receive");
    fs::write(&hook, "#!/bin/sh\necho rejected >&2\nexit 1\n").unwrap();

    let s = start(&store, &f.worktrees(), request(&f, &[&c1])).unwrap();
    let SessionState::Completed { pushed: false, push_error: Some(error), .. } = &s.state else {
        panic!("expected push failure, got {:?}", s.state);
    };
    assert!(error.contains("rejected"));
    assert!(!s.is_finished());
    assert!(Path::new(&s.worktree).exists(), "worktree kept for retry");
    assert!(dismiss(&store).is_err());

    fs::remove_file(&hook).unwrap();
    let s = retry_push(&store).unwrap();
    assert_pushed(&s);
    assert_eq!(f.remote_log("cherry-pick/release/test")[0], "JIRA-1 add a");
    dismiss(&store).unwrap();
    assert!(store.load().unwrap().is_none());
}

#[test]
fn interleaved_merged_history_is_applied_by_date() {
    let f = Fixture::new();
    f.new_branch("develop", "main");
    let d1 = f.commit("d1.txt", "1\n", "d1", "Ana", "2026-02-01T10:00:00");
    f.new_branch("feature", "develop");
    let f2 = f.commit("f2.txt", "2\n", "f2", "Ana", "2026-02-02T10:00:00");
    let f4 = f.commit("f4.txt", "4\n", "f4", "Ana", "2026-02-04T10:00:00");
    f.checkout("develop");
    let d3 = f.commit("d3.txt", "3\n", "d3", "Ana", "2026-02-03T10:00:00");
    let d5 = f.commit("d5.txt", "5\n", "d5", "Ana", "2026-02-05T10:00:00");
    f.git(&["merge", "-q", "--no-ff", "-m", "merge feature", "feature"]);
    f.new_branch("release", "main");
    f.git(&["push", "-q", "origin", "release"]);

    let s = start(&store(&f), &f.worktrees(), request(&f, &[&d5, &f4, &d3, &f2, &d1])).unwrap();

    let subjects: Vec<&str> = s.items.iter().map(|i| i.subject.as_str()).collect();
    assert_eq!(subjects, ["d1", "f2", "d3", "f4", "d5"]);
    assert_pushed(&s);
}

#[test]
fn short_hashes_are_resolved_and_ordered() {
    let Setup { f, c1, c2, c3 } = setup();
    let short = |h: &String| h[..8].to_string();
    let (s1, s2, s3) = (short(&c1), short(&c2), short(&c3));

    let s = start(&store(&f), &f.worktrees(), request(&f, &[&s3, &s1, &s2])).unwrap();

    let hashes: Vec<&str> = s.items.iter().map(|i| i.hash.as_str()).collect();
    assert_eq!(hashes, [c1.as_str(), c2.as_str(), c3.as_str()]);
}

#[test]
fn pick_finished_in_the_ide_counts_as_applied_on_continue() {
    let (f, conflicting, clean) = conflict_setup();
    let store = store(&f);
    let s = start(&store, &f.worktrees(), request(&f, &[&conflicting, &clean])).unwrap();
    let wt = Path::new(&s.worktree);
    fs::write(wt.join("a.txt"), "resolved\n").unwrap();
    common::git(wt, &["add", "a.txt"]);
    common::git_env(wt, &["cherry-pick", "--continue"], &[("GIT_EDITOR", "true")]);

    let s = continue_pick(&store).unwrap();

    assert_pushed(&s);
    assert_eq!(statuses(&s), [PickStatus::Applied, PickStatus::Applied]);
    assert!(s.items[0].new_hash.is_some());
}

#[test]
fn skip_after_pick_finished_in_the_ide_reports_applied() {
    let (f, conflicting, clean) = conflict_setup();
    let store = store(&f);
    let s = start(&store, &f.worktrees(), request(&f, &[&conflicting, &clean])).unwrap();
    let wt = Path::new(&s.worktree);
    fs::write(wt.join("a.txt"), "resolved\n").unwrap();
    common::git(wt, &["add", "a.txt"]);
    common::git_env(wt, &["cherry-pick", "--continue"], &[("GIT_EDITOR", "true")]);

    let s = skip(&store).unwrap();

    assert_eq!(statuses(&s), [PickStatus::Applied, PickStatus::Applied]);
}

#[test]
fn pick_aborted_in_the_ide_cannot_be_continued_but_can_be_skipped() {
    let (f, conflicting, clean) = conflict_setup();
    let store = store(&f);
    let s = start(&store, &f.worktrees(), request(&f, &[&conflicting, &clean])).unwrap();
    common::git(Path::new(&s.worktree), &["cherry-pick", "--abort"]);

    let err = continue_pick(&store).unwrap_err();
    assert!(err.to_string().contains("no cherry-pick in progress"), "{err}");

    let s = skip(&store).unwrap();
    assert_eq!(statuses(&s), [PickStatus::Skipped, PickStatus::Applied]);
}

#[test]
fn session_interrupted_while_running_can_be_resumed() {
    let Setup { f, c1, c2, .. } = setup();
    let store = store(&f);
    // Push fails so the worktree stays; then rewind the saved session to simulate a
    // crash after the first pick was committed but before the session was saved.
    let hook = f.remote.join("hooks").join("pre-receive");
    fs::write(&hook, "#!/bin/sh\nexit 1\n").unwrap();
    let mut s = start(&store, &f.worktrees(), request(&f, &[&c1, &c2])).unwrap();
    fs::remove_file(&hook).unwrap();
    let wt = Path::new(&s.worktree).to_path_buf();
    let first = s.items[0].new_hash.clone().unwrap();
    common::git(&wt, &["reset", "-q", "--hard", &first]);
    s.items[0].status = PickStatus::Pending;
    s.items[0].new_hash = None;
    s.items[1].status = PickStatus::Pending;
    s.items[1].new_hash = None;
    s.current = 0;
    s.state = SessionState::Running;
    s.pick_base = Some(common::git(&wt, &["rev-parse", "HEAD~1"]));
    store.save(&s).unwrap();

    let s = continue_pick(&store).unwrap();

    assert_pushed(&s);
    assert_eq!(statuses(&s), [PickStatus::Applied, PickStatus::Applied]);
    assert_eq!(f.remote_log("cherry-pick/release/test"), ["JIRA-2 add b", "JIRA-1 add a", "initial commit"]);
}

#[test]
fn unreadable_session_file_can_be_dismissed() {
    let f = Fixture::new();
    let store = store(&f);
    fs::write(f.session_file(), "{ not json").unwrap();
    assert!(store.load().is_err());

    dismiss(&store).unwrap();

    assert!(store.load().unwrap().is_none());
}

/// `cherry-pick/release/test` already exists with one commit of its own on top of release.
fn with_existing_branch(f: &Fixture) -> String {
    f.new_branch("cherry-pick/release/test", "release");
    let own = f.commit("own.txt", "own\n", "earlier pick", "Ana", "2026-02-05T10:00:00");
    f.git(&["push", "-q", "origin", "cherry-pick/release/test"]);
    // Checked out elsewhere, the branch could not be used by a worktree.
    f.checkout("develop");
    own
}

#[test]
fn an_existing_local_branch_gets_the_commits_on_top() {
    let Setup { f, c1, .. } = setup();
    with_existing_branch(&f);

    let s = start(&store(&f), &f.worktrees(), request(&f, &[&c1])).unwrap();

    assert_pushed(&s);
    assert_eq!(f.remote_log("cherry-pick/release/test"), ["JIRA-1 add a", "earlier pick", "initial commit"]);
    assert_eq!(f.git(&["log", "-1", "--format=%s", "cherry-pick/release/test"]), "JIRA-1 add a");
}

#[test]
fn a_branch_only_on_the_remote_is_checked_out_from_it() {
    let Setup { f, c1, .. } = setup();
    with_existing_branch(&f);
    f.git(&["branch", "-D", "cherry-pick/release/test"]);

    let s = start(&store(&f), &f.worktrees(), request(&f, &[&c1])).unwrap();

    assert_pushed(&s);
    assert_eq!(f.remote_log("cherry-pick/release/test"), ["JIRA-1 add a", "earlier pick", "initial commit"]);
}

#[test]
fn nothing_applied_keeps_an_existing_branch() {
    let Setup { f, c1, .. } = setup();
    let own = with_existing_branch(&f);
    // The change is already in the existing branch, so the pick comes out empty.
    f.checkout("cherry-pick/release/test");
    f.git(&["cherry-pick", &c1]);
    let tip = f.git(&["rev-parse", "HEAD"]);
    f.checkout("develop");

    let s = start(&store(&f), &f.worktrees(), request(&f, &[&c1])).unwrap();

    assert_eq!(s.state, SessionState::Completed { pushed: false, push_error: None, nothing_applied: true });
    assert_eq!(f.git(&["rev-parse", "cherry-pick/release/test"]), tip);
    assert_ne!(tip, own);
}

#[test]
fn abort_moves_an_existing_branch_back_and_keeps_it() {
    let (f, conflicting, clean) = conflict_setup();
    let own = with_existing_branch(&f);
    let store = store(&f);
    // `early` applies, then `conflicting` stops: the branch has moved when the user aborts.
    f.checkout("develop");
    let early = f.commit("e.txt", "e
", "JIRA-0 add e", "Ana", "2026-02-01T09:00:00");
    let s = start(&store, &f.worktrees(), request(&f, &[&early, &conflicting, &clean])).unwrap();
    assert!(matches!(s.state, SessionState::Conflict { .. }), "{:?}", s.state);

    let aborted = abort(&store).unwrap();

    assert!(aborted.warnings.is_empty(), "{:?}", aborted.warnings);
    assert_eq!(f.git(&["rev-parse", "cherry-pick/release/test"]), own);
    assert!(!Path::new(&s.worktree).exists());
}

#[test]
fn existing_branches_lists_the_names_found_locally_or_on_a_remote() {
    let Setup { f, .. } = setup();
    with_existing_branch(&f);
    f.git(&["push", "-q", "origin", "main:refs/heads/only/remote"]);
    f.git(&["fetch", "-q", "origin"]);
    f.git(&["branch", "only/local", "main"]);

    let names = ["cherry-pick/release/test", "only/remote", "only/local", "brand/new"].map(String::from);
    let found = existing_branches(&Git::new(&f.repo_str()), &names).unwrap();

    assert_eq!(found, ["cherry-pick/release/test", "only/remote", "only/local"]);
}

#[test]
fn pushes_when_the_remote_url_is_relative_to_the_repo() {
    let Setup { f, c1, .. } = setup();
    // A relative URL resolves against the main repository, not the worktree.
    f.git(&["remote", "set-url", "origin", "../remote.git"]);

    let s = start(&store(&f), &f.worktrees(), request(&f, &[&c1])).unwrap();

    assert_pushed(&s);
    assert_eq!(f.remote_log("cherry-pick/release/test")[0], "JIRA-1 add a");
}

#[test]
fn checks_out_targets_with_paths_longer_than_windows_max_path() {
    let Setup { f, c1, .. } = setup();
    // Committed through the index only, so the fixture never writes the long path itself.
    let deep = format!("{}/Repository.cs", ["SomeVeryLongProjectFolderName.Infrastructure"; 5].join("/"));
    f.checkout("release");
    fs::write(f.repo.join("blob.txt"), "x\n").unwrap();
    let blob = f.git(&["hash-object", "-w", "blob.txt"]);
    fs::remove_file(f.repo.join("blob.txt")).unwrap();
    f.git(&["update-index", "--add", "--cacheinfo", &format!("100644,{blob},{deep}")]);
    f.git(&["commit", "-q", "-m", "add deep file"]);
    f.git(&["push", "-q", "origin", "release"]);
    // The deep file is missing from disk; force past it.
    f.git(&["checkout", "-q", "-f", "develop"]);

    let s = start(&store(&f), &f.worktrees(), request(&f, &[&c1])).unwrap();

    assert_pushed(&s);
    assert_eq!(statuses(&s), [PickStatus::Applied]);
}

#[test]
fn failed_worktree_checkout_leaves_no_branch_behind() {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let Setup { f, c1, .. } = setup();
    // Windows cannot check out a path with ':', so `worktree add` fails after creating the branch.
    let blob = {
        fs::write(f.repo.join("blob.txt"), "x\n").unwrap();
        let blob = f.git(&["hash-object", "-w", "blob.txt"]);
        fs::remove_file(f.repo.join("blob.txt")).unwrap();
        blob
    };
    let mut mktree = Command::new("git")
        .current_dir(&f.repo)
        .arg("mktree")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    write!(mktree.stdin.take().unwrap(), "100644 blob {blob}\tbad:name.txt\n").unwrap();
    let tree = String::from_utf8(mktree.wait_with_output().unwrap().stdout).unwrap();
    let parent = f.git(&["rev-parse", "release"]);
    let commit = f.git(&["commit-tree", tree.trim(), "-p", &parent, "-m", "bad path"]);
    f.git(&["push", "-q", "-f", "origin", &format!("{commit}:refs/heads/release")]);

    let store = store(&f);
    assert!(start(&store, &f.worktrees(), request(&f, &[&c1])).is_err());

    assert_eq!(f.git(&["branch", "--list", "cherry-pick/release/test"]), "");
    assert!(store.load().unwrap().is_none(), "no session saved");
    assert_eq!(f.git(&["worktree", "list"]).lines().count(), 1);
}

fn three_with_conflict_first() -> (Fixture, SessionStore, Session, String, String) {
    let (f, conflicting, clean) = conflict_setup();
    let later = f.commit("c.txt", "c\n", "JIRA-3 add c", "Bruno", "2026-02-04T10:00:00");
    let store = store(&f);
    let s = start(&store, &f.worktrees(), request(&f, &[&conflicting, &clean, &later])).unwrap();
    (f, store, s, clean, later)
}

#[test]
fn items_carry_author_and_date() {
    let (_f, _store, s, _clean, _later) = three_with_conflict_first();
    assert_eq!(s.items[2].author, "Bruno");
    assert!(s.items[2].date.starts_with("2026-02-04T10:00:00"), "{}", s.items[2].date);
}

#[test]
fn pending_commits_after_the_current_one_can_be_removed_while_paused() {
    use cherrypick_masive_lib::cherry_pick::remove_pending;
    let (_f, store, s, clean, later) = three_with_conflict_first();
    let current = s.items[0].hash.clone();

    // The commit in conflict is not removable: Skip handles it.
    let s = remove_pending(&store, &[later.clone(), current.clone()]).unwrap();

    let hashes: Vec<&str> = s.items.iter().map(|i| i.hash.as_str()).collect();
    assert_eq!(hashes, [current.as_str(), clean.as_str()]);
    assert_eq!(store.load().unwrap().unwrap().items.len(), 2, "persisted");
    fs::write(Path::new(&s.worktree).join("a.txt"), "resolved\n").unwrap();
    let s = continue_pick(&store).unwrap();
    assert_pushed(&s);
    assert_eq!(statuses(&s), [PickStatus::Applied, PickStatus::Applied]);
}

#[test]
fn removing_commits_needs_a_paused_session() {
    use cherrypick_masive_lib::cherry_pick::remove_pending;
    let Setup { f, c1, c2, .. } = setup();
    let store = store(&f);
    let err = remove_pending(&store, &[c2.clone()]).unwrap_err();
    assert_eq!(err.to_string(), "there is no active cherry-pick session");
    start(&store, &f.worktrees(), request(&f, &[&c1, &c2])).unwrap();
    assert!(remove_pending(&store, &[c2]).is_err());
}

#[test]
fn conflict_status_turns_resolved_when_markers_are_gone() {
    use cherrypick_masive_lib::cherry_pick::conflict_status;
    let (_f, store, s, _clean, _later) = three_with_conflict_first();

    let status = conflict_status(&store).unwrap();
    assert!(!status.resolved);
    assert_eq!(status.unresolved, ["a.txt"]);

    fs::write(Path::new(&s.worktree).join("a.txt"), "resolved\n").unwrap();
    let status = conflict_status(&store).unwrap();
    assert!(status.resolved);
    assert!(status.unresolved.is_empty());
}

#[test]
fn conflict_status_is_resolved_when_committed_in_the_ide_and_not_when_aborted() {
    use cherrypick_masive_lib::cherry_pick::conflict_status;
    let (_f, store, s, _clean, _later) = three_with_conflict_first();
    let wt = Path::new(&s.worktree);
    common::git(wt, &["cherry-pick", "--abort"]);
    assert!(!conflict_status(&store).unwrap().resolved, "aborted outside the app");

    let (_f, store, s, _clean, _later) = three_with_conflict_first();
    let wt = Path::new(&s.worktree);
    fs::write(wt.join("a.txt"), "resolved\n").unwrap();
    common::git(wt, &["add", "a.txt"]);
    common::git_env(wt, &["cherry-pick", "--continue"], &[("GIT_EDITOR", "true")]);
    assert!(conflict_status(&store).unwrap().resolved);
}

#[test]
fn sessions_saved_before_author_and_date_still_load() {
    let f = Fixture::new();
    let old = r#"{"repo":"r","target":"origin/release","branch":"b","worktree":"w","items":[{"hash":"abc","subject":"s","status":"pending","newHash":null}],"current":0,"state":{"kind":"conflict","files":["a.txt"]},"warnings":[]}"#;
    fs::write(f.session_file(), old).unwrap();
    let s = store(&f).load().unwrap().unwrap();
    assert_eq!((s.items[0].author.as_str(), s.items[0].date.as_str()), ("", ""));
    assert_eq!(s.restore_to, None);
}

#[test]
fn conflict_file_shows_target_commit_and_current_versions() {
    use cherrypick_masive_lib::cherry_pick::conflict_file;
    let (f, conflicting, clean) = conflict_setup();
    let store = store(&f);
    let s = start(&store, &f.worktrees(), request(&f, &[&conflicting, &clean])).unwrap();

    let c = conflict_file(&store, "a.txt").unwrap();
    assert_eq!(c.path, "a.txt");
    assert_eq!(c.target.as_deref(), Some("release\n"), "the target branch side");
    assert_eq!(c.incoming.as_deref(), Some("develop\n"), "the picked commit side");
    let working = c.working.as_deref().unwrap();
    assert!(working.starts_with("<<<<<<< ") && working.contains("=======") && working.contains(">>>>>>> "), "{working}");
    assert_eq!(c.first_conflict_line, Some(1));
    assert_eq!(c.target_label, "origin/release");
    assert!(c.incoming_label.starts_with(&conflicting[..7]) && c.incoming_label.contains("JIRA-1 edit a"), "{}", c.incoming_label);
    assert!(!c.binary && !c.too_large);

    // Resolved in the IDE: the current file has no markers left.
    fs::write(Path::new(&s.worktree).join("a.txt"), "resolved\n").unwrap();
    let c = conflict_file(&store, "a.txt").unwrap();
    assert_eq!((c.working.as_deref(), c.first_conflict_line), (Some("resolved\n"), None));
    assert_eq!(c.target.as_deref(), Some("release\n"));
}

#[test]
fn conflict_file_only_reads_conflicted_files_of_a_paused_session() {
    use cherrypick_masive_lib::cherry_pick::conflict_file;
    let (f, conflicting, clean) = conflict_setup();
    let store = store(&f);
    assert!(conflict_file(&store, "a.txt").is_err(), "no session");
    start(&store, &f.worktrees(), request(&f, &[&conflicting, &clean])).unwrap();
    let err = conflict_file(&store, "b.txt").unwrap_err();
    assert!(err.to_string().contains("not a conflicted file"), "{err}");
    assert!(conflict_file(&store, "../outside.txt").is_err());
}

// ---- S8: resolve line endings ----------------------------------------------------

const LF_BASE: &str = "a\nb\nc\nd\n";

/// a.txt is `a b c d` (LF) in main; `develop` changes b to B keeping LF; `release`
/// rewrites the file with CRLF, optionally also changing line b to `target_b`.
/// Picking `develop`'s commit conflicts on the whole file.
fn eol_setup(target_b: &str) -> (Fixture, SessionStore, Session) {
    let f = Fixture::new();
    f.commit("a.txt", LF_BASE, "add a", "Ana", DATE);
    f.git(&["push", "-q", "origin", "main"]);
    f.new_branch("develop", "main");
    let pick = f.commit("a.txt", "a\nB\nc\nd\n", "JIRA-1 b to B", "Ana", "2026-02-02T10:00:00");
    f.new_branch("release", "main");
    f.commit("a.txt", &format!("a\r\n{target_b}\r\nc\r\nd\r\n"), "release to crlf", "Ana", "2026-02-02T11:00:00");
    f.git(&["push", "-q", "origin", "release"]);
    let store = store(&f);
    let s = start(&store, &f.worktrees(), request(&f, &[&pick])).unwrap();
    assert_eq!(s.state, SessionState::Conflict { files: vec!["a.txt".into()] }, "whole-file conflict expected");
    (f, store, s)
}

fn raw_git(dir: &Path, args: &[&str]) -> std::process::Output {
    std::process::Command::new("git").current_dir(dir).args(args).output().unwrap()
}

/// What git merges when CR at end of line is ignored: `git merge-file -p` on the LF
/// versions, converted to CRLF afterwards.
fn merge_ignoring_cr(base: &str, ours: &str, theirs: &str) -> String {
    let dir = tempfile::tempdir().unwrap();
    let lf = |s: &str| s.replace("\r\n", "\n");
    for (name, content) in [("ours", ours), ("base", base), ("theirs", theirs)] {
        fs::write(dir.path().join(name), lf(content)).unwrap();
    }
    let out = raw_git(dir.path(), &["merge-file", "-p", "ours", "base", "theirs"]);
    assert!(out.status.success(), "clean merge expected");
    String::from_utf8(out.stdout).unwrap().replace('\n', "\r\n")
}

fn staged_conflict(wt: &Path, path: &str) -> bool {
    !common::git(wt, &["ls-files", "-u", "--", path]).is_empty()
}

#[test]
fn conflict_file_reports_a_line_ending_mismatch_only_when_the_sides_differ() {
    use cherrypick_masive_lib::cherry_pick::conflict_file;
    let (_f, store, _s) = eol_setup("b");
    assert!(conflict_file(&store, "a.txt").unwrap().eol_mismatch);

    let (f, conflicting, clean) = conflict_setup();
    let store = self::store(&f);
    start(&store, &f.worktrees(), request(&f, &[&conflicting, &clean])).unwrap();
    assert!(!conflict_file(&store, "a.txt").unwrap().eol_mismatch, "same line endings on both sides");
}

#[test]
fn resolve_line_endings_merges_cleanly_keeps_crlf_and_pushes_a_one_line_change() {
    use cherrypick_masive_lib::cherry_pick::{conflict_file, resolve_line_endings};
    let (f, store, s) = eol_setup("b");
    let wt = Path::new(&s.worktree);

    let c = resolve_line_endings(&store, "a.txt").unwrap();

    let content = fs::read(wt.join("a.txt")).unwrap();
    assert_eq!(String::from_utf8(content).unwrap(), "a\r\nB\r\nc\r\nd\r\n");
    // No content lost: the same as git's merge ignoring CR, with the target's CRLF.
    assert_eq!(
        fs::read_to_string(wt.join("a.txt")).unwrap(),
        merge_ignoring_cr(LF_BASE, "a\r\nb\r\nc\r\nd\r\n", "a\nB\nc\nd\n")
    );
    assert_eq!(c.working.as_deref(), Some("a\r\nB\r\nc\r\nd\r\n"));
    assert_eq!(c.first_conflict_line, None);
    assert!(!c.eol_mismatch, "resolved and staged: no stages left");
    assert!(!staged_conflict(wt, "a.txt"), "clean result is added to the index");
    assert!(!conflict_file(&store, "a.txt").unwrap().eol_mismatch);
    // Temp copies are gone: none in the worktree nor in its git dir.
    assert_eq!(common::git(wt, &["status", "--porcelain", "--untracked-files=all"]), "M  a.txt");
    let git_dir = common::git(wt, &["rev-parse", "--absolute-git-dir"]);
    let leftovers: Vec<_> = fs::read_dir(&git_dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().starts_with(".merge_file"))
        .collect();
    assert!(leftovers.is_empty(), "{leftovers:?}");

    let s = continue_pick(&store).unwrap();

    assert_pushed(&s);
    assert_eq!(statuses(&s), [PickStatus::Applied]);
    let numstat = common::git(&f.remote, &["show", "--numstat", "--format=", "cherry-pick/release/test"]);
    assert_eq!(numstat, "1\t1\ta.txt");
    let pushed = raw_git(&f.remote, &["show", "cherry-pick/release/test:a.txt"]).stdout;
    assert_eq!(String::from_utf8(pushed).unwrap(), "a\r\nB\r\nc\r\nd\r\n");
}

#[test]
fn resolve_line_endings_keeps_markers_around_real_conflicts_only() {
    use cherrypick_masive_lib::cherry_pick::resolve_line_endings;
    let (_f, store, s) = eol_setup("X");
    let wt = Path::new(&s.worktree);

    let c = resolve_line_endings(&store, "a.txt").unwrap();

    let content = fs::read_to_string(wt.join("a.txt")).unwrap();
    let lines: Vec<&str> = content.split_inclusive('\n').collect();
    assert!(lines.iter().all(|l| l.ends_with("\r\n")), "target CRLF everywhere: {content:?}");
    assert_eq!(lines[0], "a\r\n", "line a is outside the block");
    assert!(lines[1].starts_with("<<<<<<< "), "{content:?}");
    assert_eq!(lines[2], "X\r\n");
    assert_eq!(lines[3], "=======\r\n");
    assert_eq!(lines[4], "B\r\n");
    assert!(lines[5].starts_with(">>>>>>> "), "{content:?}");
    assert_eq!(&lines[6..], ["c\r\n", "d\r\n"], "lines c and d are outside the block");
    assert_eq!(c.first_conflict_line, Some(2));
    assert!(staged_conflict(wt, "a.txt"), "not added while markers remain");

    let err = continue_pick(&store).unwrap_err();
    assert!(err.to_string().contains("unresolved conflict markers in: a.txt"), "{err}");
}

#[test]
fn resolve_line_endings_rejects_files_it_cannot_fix_and_leaves_them_unchanged() {
    use cherrypick_masive_lib::cherry_pick::{conflict_file, resolve_line_endings};
    // Not a conflicted file of the session.
    let (_f, store, s) = eol_setup("b");
    let file = Path::new(&s.worktree).join("a.txt");
    let before = fs::read(&file).unwrap();
    let err = resolve_line_endings(&store, "base.txt").unwrap_err();
    assert!(err.to_string().contains("not a conflicted file"), "{err}");
    assert_eq!(fs::read(&file).unwrap(), before);

    // Same line endings on both sides.
    let (f, conflicting, clean) = conflict_setup();
    let store = self::store(&f);
    let s = start(&store, &f.worktrees(), request(&f, &[&conflicting, &clean])).unwrap();
    let file = Path::new(&s.worktree).join("a.txt");
    let before = fs::read(&file).unwrap();
    let err = resolve_line_endings(&store, "a.txt").unwrap_err();
    assert_eq!(err.to_string(), "no line ending difference to resolve in: a.txt");
    assert_eq!(fs::read(&file).unwrap(), before);

    // Added on both sides: there is no base to merge from.
    let f = Fixture::new();
    f.new_branch("develop", "main");
    let pick = f.commit("n.txt", "x\nB\n", "JIRA-1 add n", "Ana", "2026-02-02T10:00:00");
    f.new_branch("release", "main");
    f.commit("n.txt", "x\r\ny\r\n", "release add n", "Ana", "2026-02-02T11:00:00");
    f.git(&["push", "-q", "origin", "release"]);
    let store = self::store(&f);
    let s = start(&store, &f.worktrees(), request(&f, &[&pick])).unwrap();
    assert_eq!(s.state, SessionState::Conflict { files: vec!["n.txt".into()] });
    assert!(!conflict_file(&store, "n.txt").unwrap().eol_mismatch, "hidden without a base");
    let file = Path::new(&s.worktree).join("n.txt");
    let before = fs::read(&file).unwrap();
    let err = resolve_line_endings(&store, "n.txt").unwrap_err();
    assert_eq!(err.to_string(), "the file has no common base to merge from: n.txt");
    assert_eq!(fs::read(&file).unwrap(), before);
    assert!(staged_conflict(Path::new(&s.worktree), "n.txt"));
}

// ---- S11: compare target vs commit -------------------------------------------------

/// Removed and added lines of a unified patch, headers left out.
fn changed(patch: &str) -> (Vec<String>, Vec<String>) {
    let body = patch.lines().skip_while(|l| !l.starts_with("@@"));
    let (mut del, mut add) = (Vec::new(), Vec::new());
    for l in body {
        let l = l.trim_end_matches('\r');
        if let Some(t) = l.strip_prefix('-') {
            del.push(t.to_string());
        } else if let Some(t) = l.strip_prefix('+') {
            add.push(t.to_string());
        }
    }
    (del, add)
}

#[test]
fn conflict_compare_shows_only_the_real_change_when_ignoring_line_endings() {
    use cherrypick_masive_lib::cherry_pick::conflict_compare;
    let (_f, store, _s) = eol_setup("b");

    let patch = conflict_compare(&store, "a.txt", true).unwrap();
    assert_eq!(changed(&patch), (vec!["b".to_string()], vec!["B".to_string()]), "{patch}");
    let context: Vec<&str> = patch.lines().filter(|l| l.starts_with(' ')).map(|l| l.trim_end_matches('\r')).collect();
    assert_eq!(context, [" a", " c", " d"], "the whole file is in the patch: {patch}");

    let patch = conflict_compare(&store, "a.txt", false).unwrap();
    let (del, add) = changed(&patch);
    assert_eq!(del, ["a", "b", "c", "d"], "every CRLF line differs: {patch}");
    assert_eq!(add, ["a", "B", "c", "d"], "{patch}");
}

#[test]
fn conflict_compare_only_reads_conflicted_files_of_a_paused_session() {
    use cherrypick_masive_lib::cherry_pick::conflict_compare;
    let (f, conflicting, clean) = conflict_setup();
    let store = store(&f);
    assert!(conflict_compare(&store, "a.txt", true).is_err(), "no session");
    start(&store, &f.worktrees(), request(&f, &[&conflicting, &clean])).unwrap();
    let err = conflict_compare(&store, "b.txt", true).unwrap_err();
    assert!(err.to_string().contains("not a conflicted file"), "{err}");
    assert!(conflict_compare(&store, "../outside.txt", true).is_err());

    let patch = conflict_compare(&store, "a.txt", true).unwrap();
    assert_eq!(changed(&patch), (vec!["release".to_string()], vec!["develop".to_string()]), "{patch}");
}

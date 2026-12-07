mod common;

use std::fs;
use std::path::Path;

use cherrypick_masive_lib::cherry_pick::{abort, dismiss, retry_push, start, PickStatus, SessionStore, StartRequest};
use cherrypick_masive_lib::queue::{advance_queue, start_queue, QueueRequest, QueueStore, QueueTarget};
use cherrypick_masive_lib::run_history::{RunCommit, RunHistoryStore, RunOutcome, RunRecord, MAX_RECORDS};
use common::Fixture;

fn record(id: &str) -> RunRecord {
    RunRecord {
        id: id.into(),
        finished_at: "2026-10-28T10:00:00+00:00".into(),
        repo: "C:/work/repo".into(),
        target: "origin/release".into(),
        branch: format!("cp/{id}"),
        outcome: RunOutcome::Pushed,
        push_error: None,
        commits: vec![
            RunCommit { hash: "a".into(), subject: "one".into(), author: "Ana".into(), status: PickStatus::Applied, new_hash: Some("b".into()) },
            RunCommit { hash: "c".into(), subject: "two".into(), author: "Ana".into(), status: PickStatus::Empty, new_hash: None },
            RunCommit { hash: "d".into(), subject: "three".into(), author: "Ana".into(), status: PickStatus::Skipped, new_hash: None },
        ],
    }
}

fn ids(store: &RunHistoryStore) -> Vec<String> {
    store.list().into_iter().map(|r| r.id).collect()
}

#[test]
fn store_lists_newest_first_and_survives_a_new_instance() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("history.json");
    let store = RunHistoryStore::new(path.clone());
    assert!(store.list().is_empty(), "missing file is an empty history");

    store.append(record("r1")).unwrap();
    store.append(record("r2")).unwrap();

    assert_eq!(ids(&RunHistoryStore::new(path)), ["r2", "r1"]);
    let r = &store.list()[1];
    assert_eq!((r.applied(), r.empty(), r.skipped()), (1, 1, 1));
}

#[test]
fn store_keeps_at_most_200_records_dropping_the_oldest() {
    let dir = tempfile::tempdir().unwrap();
    let store = RunHistoryStore::new(dir.path().join("history.json"));
    for i in 0..MAX_RECORDS + 5 {
        store.append(record(&format!("r{i}"))).unwrap();
    }
    let list = ids(&store);
    assert_eq!(MAX_RECORDS, 200);
    assert_eq!(list.len(), 200);
    assert_eq!(list[0], "r204");
    assert_eq!(list[199], "r5");
}

#[test]
fn store_appending_an_existing_id_replaces_it_and_moves_it_first() {
    let dir = tempfile::tempdir().unwrap();
    let store = RunHistoryStore::new(dir.path().join("history.json"));
    store.append(record("r1")).unwrap();
    store.append(record("r2")).unwrap();
    let mut again = record("r1");
    again.outcome = RunOutcome::Aborted;
    store.append(again).unwrap();

    let list = store.list();
    assert_eq!(list.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["r1", "r2"]);
    assert_eq!(list[0].outcome, RunOutcome::Aborted);
}

#[test]
fn store_removes_one_record_or_clears_all() {
    let dir = tempfile::tempdir().unwrap();
    let store = RunHistoryStore::new(dir.path().join("history.json"));
    for id in ["r1", "r2", "r3"] {
        store.append(record(id)).unwrap();
    }
    store.remove("r2").unwrap();
    assert_eq!(ids(&store), ["r3", "r1"]);
    store.remove("unknown").unwrap();
    assert_eq!(ids(&store), ["r3", "r1"]);

    store.clear().unwrap();
    assert!(store.list().is_empty());
    store.clear().unwrap();
}

#[test]
fn store_treats_a_corrupt_file_as_empty_and_can_write_again() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("history.json");
    fs::write(&path, "{ not json").unwrap();
    let store = RunHistoryStore::new(path);

    assert!(store.list().is_empty());
    store.append(record("r1")).unwrap();
    assert_eq!(ids(&store), ["r1"]);
}

#[test]
fn records_serialize_in_camel_case_for_the_ui() {
    let mut r = record("r1");
    r.outcome = RunOutcome::NothingToPush;
    let json = serde_json::to_value(&r).unwrap();
    assert_eq!(json["outcome"], "nothingToPush");
    assert_eq!(json["finishedAt"], "2026-10-28T10:00:00+00:00");
    assert_eq!(json["pushError"], serde_json::Value::Null);
    assert_eq!(json["commits"][0]["newHash"], "b");
    assert_eq!(json["commits"][1]["status"], "empty");
    r.outcome = RunOutcome::PushFailed;
    assert_eq!(serde_json::to_value(&r).unwrap()["outcome"], "pushFailed");
}

// ---- Integration with sessions and queues ----

/// `develop` has `edit_a` (conflicts on `release`) and `add_b`; `release` and `release2` are pushed.
struct Setup {
    f: Fixture,
    edit_a: String,
    add_b: String,
}

fn setup() -> Setup {
    let f = Fixture::new();
    f.commit("a.txt", "line\n", "add a", "Ana", "2026-01-02T10:00:00");
    f.git(&["push", "-q", "origin", "main"]);
    f.new_branch("develop", "main");
    let edit_a = f.commit("a.txt", "develop\n", "JIRA-1 edit a", "Ana", "2026-02-01T10:00:00");
    let add_b = f.commit("b.txt", "b\n", "JIRA-2 add b", "Ana", "2026-02-02T10:00:00");
    f.new_branch("release", "main");
    f.commit("a.txt", "release\n", "release edit a", "Ana", "2026-02-01T11:00:00");
    f.git(&["push", "-q", "origin", "release"]);
    f.new_branch("release2", "main");
    f.git(&["push", "-q", "origin", "release2"]);
    f.checkout("develop");
    Setup { f, edit_a, add_b }
}

fn store(f: &Fixture) -> SessionStore {
    SessionStore::new(f.session_file())
}

/// The history the app reads: `history.json` next to `session.json` in the app data folder.
fn history(f: &Fixture) -> RunHistoryStore {
    RunHistoryStore::new(f.dir.path().join("history.json"))
}

fn request(f: &Fixture, target: &str, hashes: &[&String]) -> StartRequest {
    StartRequest {
        repo: f.repo_str(),
        target: target.into(),
        branch: "cp/test".into(),
        hashes: hashes.iter().map(|h| h.to_string()).collect(),
    }
}

fn statuses(r: &RunRecord) -> Vec<PickStatus> {
    r.commits.iter().map(|c| c.status).collect()
}

#[test]
fn a_pushed_session_writes_one_record_and_dismiss_adds_none() {
    let Setup { f, add_b, .. } = setup();
    let store = store(&f);

    let s = start(&store, &f.worktrees(), request(&f, "origin/release2", &[&add_b])).unwrap();
    assert!(s.is_finished());
    dismiss(&store).unwrap();

    let list = history(&f).list();
    assert_eq!(list.len(), 1, "{list:?}");
    let r = &list[0];
    assert_eq!(r.outcome, RunOutcome::Pushed);
    assert_eq!((r.repo.as_str(), r.target.as_str(), r.branch.as_str()), (s.repo.as_str(), "origin/release2", "cp/test"));
    assert_eq!(r.push_error, None);
    assert_eq!(statuses(r), [PickStatus::Applied]);
    assert_eq!(r.commits[0].hash, add_b);
    assert_eq!(r.commits[0].subject, "JIRA-2 add b");
    assert_eq!(r.commits[0].author, "Ana");
    assert_eq!(r.commits[0].new_hash, s.items[0].new_hash);
    assert!(!r.id.is_empty());
    assert!(chrono::DateTime::parse_from_rfc3339(&r.finished_at).is_ok(), "{}", r.finished_at);
}

#[test]
fn a_nothing_applied_session_is_recorded_as_nothing_to_push() {
    let Setup { f, add_b, .. } = setup();
    f.checkout("release2");
    f.git(&["cherry-pick", &add_b]);
    f.git(&["push", "-q", "origin", "release2"]);
    f.checkout("develop");
    let store = store(&f);

    start(&store, &f.worktrees(), request(&f, "origin/release2", &[&add_b])).unwrap();
    dismiss(&store).unwrap();

    let list = history(&f).list();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].outcome, RunOutcome::NothingToPush);
    assert_eq!(statuses(&list[0]), [PickStatus::Empty]);
    assert_eq!((list[0].applied(), list[0].empty(), list[0].skipped()), (0, 1, 0));
}

#[test]
fn an_aborted_session_is_recorded_before_its_file_is_deleted() {
    let Setup { f, edit_a, add_b } = setup();
    let store = store(&f);
    start(&store, &f.worktrees(), request(&f, "origin/release", &[&edit_a, &add_b])).unwrap();
    assert!(history(&f).list().is_empty(), "a paused session is not a finished run");

    abort(&store).unwrap();

    assert!(store.load().unwrap().is_none());
    let list = history(&f).list();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].outcome, RunOutcome::Aborted);
    assert_eq!(statuses(&list[0]), [PickStatus::Pending, PickStatus::Pending]);
}

#[test]
fn a_push_failure_is_recorded_once_and_updated_by_a_successful_retry() {
    let Setup { f, add_b, .. } = setup();
    let store = store(&f);
    let hook = f.remote.join("hooks").join("pre-receive");
    fs::write(&hook, "#!/bin/sh\necho rejected >&2\nexit 1\n").unwrap();

    start(&store, &f.worktrees(), request(&f, "origin/release2", &[&add_b])).unwrap();
    let list = history(&f).list();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].outcome, RunOutcome::PushFailed);
    assert!(list[0].push_error.as_deref().is_some_and(|e| e.contains("rejected")));
    let id = list[0].id.clone();

    fs::remove_file(&hook).unwrap();
    retry_push(&store).unwrap();
    dismiss(&store).unwrap();

    let list = history(&f).list();
    assert_eq!(list.len(), 1, "{list:?}");
    assert_eq!(list[0].id, id);
    assert_eq!(list[0].outcome, RunOutcome::Pushed);
    assert_eq!(list[0].push_error, None);
}

#[test]
fn aborting_after_a_push_failure_turns_the_record_into_aborted() {
    let Setup { f, add_b, .. } = setup();
    let store = store(&f);
    fs::write(f.remote.join("hooks").join("pre-receive"), "#!/bin/sh\nexit 1\n").unwrap();

    start(&store, &f.worktrees(), request(&f, "origin/release2", &[&add_b])).unwrap();
    abort(&store).unwrap();

    let list = history(&f).list();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].outcome, RunOutcome::Aborted);
}

#[test]
fn a_two_target_queue_records_each_target_once_including_the_aborted_one() {
    let Setup { f, edit_a, .. } = setup();
    let (qs, ss) = (QueueStore::new(f.dir.path().join("queue.json")), store(&f));
    let req = QueueRequest {
        repo: f.repo_str(),
        hashes: vec![edit_a.clone()],
        targets: [("origin/release", "cp/r1"), ("origin/release2", "cp/r2")]
            .iter()
            .map(|(t, b)| QueueTarget { target: t.to_string(), branch: b.to_string() })
            .collect(),
    };
    start_queue(&qs, &ss, &f.worktrees(), req).unwrap();
    abort(&ss).unwrap();
    let state = advance_queue(&qs, &ss, &f.worktrees()).unwrap();
    assert!(state.session.is_none());
    // Advancing a finished queue again must not write anything more.
    advance_queue(&qs, &ss, &f.worktrees()).unwrap();

    let list = history(&f).list();
    let summary: Vec<(&str, &str, RunOutcome)> = list.iter().map(|r| (r.target.as_str(), r.branch.as_str(), r.outcome)).collect();
    assert_eq!(
        summary,
        [("origin/release2", "cp/r2", RunOutcome::Pushed), ("origin/release", "cp/r1", RunOutcome::Aborted)]
    );
    assert_ne!(list[0].id, list[1].id);
}

#[test]
fn a_history_that_cannot_be_written_does_not_break_the_run() {
    let Setup { f, add_b, .. } = setup();
    // A folder where the file should be: every history write fails.
    fs::create_dir_all(f.dir.path().join("history.json").join("blocked")).unwrap();
    let store = store(&f);

    let s = start(&store, &f.worktrees(), request(&f, "origin/release2", &[&add_b])).unwrap();

    assert!(s.is_finished());
    assert_eq!(f.remote_log("cp/test")[0], "JIRA-2 add b");
    assert!(history(&f).list().is_empty());
    assert!(Path::new(&f.dir.path().join("history.json")).is_dir());
}

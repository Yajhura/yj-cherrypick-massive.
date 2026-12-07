mod common;

use cherrypick_masive_lib::commits::{list_authors, list_commits, Author, CommitQuery};
use cherrypick_masive_lib::git::Git;
use cherrypick_masive_lib::history::{commit_diff, commit_stat};
use cherrypick_masive_lib::repo::{list_branches, resolve_root};
use common::Fixture;

const PATTERN: &str = r"[A-Z]+-\d+";

fn query(source: &str) -> CommitQuery {
    CommitQuery {
        source: source.into(),
        ticket_pattern: PATTERN.into(),
        ..Default::default()
    }
}

/// develop: three commits by two authors plus a merge of `feature`.
fn develop_fixture() -> Fixture {
    let f = Fixture::new();
    f.new_branch("develop", "main");
    f.commit("a.txt", "a\n", "JIRA-1 add a", "Ana", "2026-02-01T10:00:00");
    f.commit("b.txt", "b\n", "JIRA-2 add b", "Bruno", "2026-02-10T10:00:00");
    f.new_branch("feature", "develop");
    f.commit("c.txt", "c\n", "OPS-7 add c\n\nrefs JIRA-2 and OPS-7", "Ana", "2026-03-01T10:00:00");
    f.checkout("develop");
    common::git_env(
        &f.repo,
        &["merge", "-q", "--no-ff", "-m", "Merge feature", "feature"],
        &[("GIT_AUTHOR_DATE", "2026-03-02T10:00:00"), ("GIT_COMMITTER_DATE", "2026-03-02T10:00:00")],
    );
    f
}

#[test]
fn lists_commits_with_tickets_and_merge_flag() {
    let f = develop_fixture();
    let list = list_commits(&Git::new(&f.repo), &query("develop")).unwrap();
    let subjects: Vec<&str> = list.commits.iter().map(|c| c.subject.as_str()).collect();
    assert_eq!(subjects, ["Merge feature", "OPS-7 add c", "JIRA-2 add b", "JIRA-1 add a", "initial commit"]);
    assert!(list.commits[0].is_merge);
    assert!(list.commits[1..].iter().all(|c| !c.is_merge));
    assert_eq!(list.commits[1].tickets, ["OPS-7", "JIRA-2"]);
    assert_eq!(list.commits[3].author_name, "Ana");
    assert_eq!(list.commits[3].short_hash.len(), 8);
    assert!(!list.truncated);
}

#[test]
fn filters_by_author_text_ticket_and_date_range() {
    let f = develop_fixture();
    let git = Git::new(&f.repo);
    let subjects = |q: CommitQuery| -> Vec<String> {
        list_commits(&git, &q).unwrap().commits.into_iter().map(|c| c.subject).collect()
    };

    assert_eq!(subjects(CommitQuery { author: Some("bruno".into()), ..query("develop") }), ["JIRA-2 add b"]);
    assert_eq!(subjects(CommitQuery { text: Some("ADD C".into()), ..query("develop") }), ["OPS-7 add c"]);
    // Exact ticket match: JIRA-2 appears in the subject of one commit and the body of another.
    assert_eq!(
        subjects(CommitQuery { ticket: Some("jira-2".into()), ..query("develop") }),
        ["OPS-7 add c", "JIRA-2 add b"]
    );
    assert!(subjects(CommitQuery { ticket: Some("JIRA-".into()), ..query("develop") }).is_empty());
    assert_eq!(
        subjects(CommitQuery {
            since: Some("2026-02-01".into()),
            until: Some("2026-02-10".into()),
            ..query("develop")
        }),
        ["JIRA-2 add b", "JIRA-1 add a"]
    );
}

#[test]
fn branch_diff_lists_only_missing_commits_and_flags_already_applied() {
    let f = develop_fixture();
    let c1 = f.git(&["log", "--format=%H", "--grep=JIRA-1", "develop"]);
    let c2 = f.git(&["log", "--format=%H", "--grep=JIRA-2 add b", "develop"]);
    f.new_branch("release", "main");
    // Same patch, no trailer: detected by patch-id.
    f.git(&["cherry-pick", &c1]);
    // Trailer but different content: detected by `cherry picked from commit`.
    f.git(&["cherry-pick", "-x", &c2]);
    std::fs::write(f.repo.join("b.txt"), "b changed\n").unwrap();
    f.git(&["commit", "-q", "-a", "--amend", "--no-edit"]);

    let list = list_commits(
        &Git::new(&f.repo),
        &CommitQuery { target: Some("release".into()), ..query("develop") },
    )
    .unwrap();
    let flagged: Vec<(&str, bool)> = list
        .commits
        .iter()
        .map(|c| (c.subject.as_str(), c.already_in_target))
        .collect();
    assert_eq!(
        flagged,
        [("Merge feature", false), ("OPS-7 add c", false), ("JIRA-2 add b", true), ("JIRA-1 add a", true)]
    );
}

#[test]
fn rejects_invalid_ticket_pattern_and_missing_source() {
    let f = Fixture::new();
    let git = Git::new(&f.repo);
    let err = list_commits(&git, &CommitQuery { ticket_pattern: "[".into(), ..query("main") }).unwrap_err();
    assert!(err.to_string().contains("invalid ticket pattern"));
    assert!(list_commits(&git, &query(" ")).is_err());
}

#[test]
fn filters_by_hash_prefix_full_short_uppercase_or_several() {
    let f = develop_fixture();
    let git = Git::new(&f.repo);
    let a = f.git(&["log", "--format=%H", "--grep=JIRA-1 add a", "develop"]).trim().to_string();
    let b = f.git(&["log", "--format=%H", "--grep=JIRA-2 add b", "develop"]).trim().to_string();
    let subjects = |q: CommitQuery| -> Vec<String> {
        list_commits(&git, &q).unwrap().commits.into_iter().map(|c| c.subject).collect()
    };
    let by_hash = |h: &str| CommitQuery { hash: Some(h.into()), ..query("develop") };

    assert_eq!(subjects(by_hash(&a)), ["JIRA-1 add a"]);
    assert_eq!(subjects(by_hash(&a[..7])), ["JIRA-1 add a"]);
    assert_eq!(subjects(by_hash(&format!("  {}  ", a[..7].to_uppercase()))), ["JIRA-1 add a"]);
    assert_eq!(
        subjects(by_hash(&format!("{}, {};{} ", &a[..8], &b[..10], &b[..7]))),
        ["JIRA-2 add b", "JIRA-1 add a"]
    );
    assert!(subjects(by_hash("xyz")).is_empty());
    assert!(subjects(by_hash("develop")).is_empty());
    // Blank means no hash filter.
    assert_eq!(subjects(by_hash("   ")).len(), 5);
}

#[test]
fn hash_filter_combines_with_the_other_filters() {
    let f = develop_fixture();
    let git = Git::new(&f.repo);
    let a = f.git(&["log", "--format=%H", "--grep=JIRA-1 add a", "develop"]).trim().to_string();
    let b = f.git(&["log", "--format=%H", "--grep=JIRA-2 add b", "develop"]).trim().to_string();
    let both = format!("{} {}", &a[..7], &b[..7]);
    let subjects = |q: CommitQuery| -> Vec<String> {
        list_commits(&git, &q).unwrap().commits.into_iter().map(|c| c.subject).collect()
    };

    assert_eq!(
        subjects(CommitQuery { hash: Some(both.clone()), author: Some("bruno".into()), ..query("develop") }),
        ["JIRA-2 add b"]
    );
    assert_eq!(
        subjects(CommitQuery { hash: Some(both.clone()), text: Some("add a".into()), ..query("develop") }),
        ["JIRA-1 add a"]
    );
    // A date range that excludes the commit leaves nothing.
    assert!(subjects(CommitQuery {
        hash: Some(a[..7].into()),
        since: Some("2026-03-01".into()),
        until: Some("2026-03-31".into()),
        ..query("develop")
    })
    .is_empty());
    // Limit and truncated apply after the hash filter.
    let list = list_commits(&git, &CommitQuery { hash: Some(both), limit: Some(1), ..query("develop") }).unwrap();
    assert_eq!(list.commits.len(), 1);
    assert!(list.truncated);
}

#[test]
fn limit_truncates_the_list() {
    let f = develop_fixture();
    let list = list_commits(&Git::new(&f.repo), &CommitQuery { limit: Some(2), ..query("develop") }).unwrap();
    assert_eq!(list.commits.len(), 2);
    assert!(list.truncated);
}

#[test]
fn stat_and_diff_of_a_commit() {
    let f = Fixture::new();
    let hash = f.commit("a.txt", "one\ntwo\n", "add a", "Ana", "2026-02-01T10:00:00");
    let git = Git::new(&f.repo);
    let stat = commit_stat(&git, &hash, false).unwrap();
    assert_eq!(stat.len(), 1);
    assert_eq!(stat[0].path, "a.txt");
    assert_eq!((stat[0].additions, stat[0].deletions), (Some(2), Some(0)));
    let diff = commit_diff(&git, &hash, false).unwrap();
    assert!(diff.patch.contains("+one"));
    assert!(!diff.truncated);
}

#[test]
fn resolves_root_and_lists_local_and_remote_branches() {
    let f = develop_fixture();
    f.git(&["push", "-q", "origin", "develop"]);
    f.git(&["fetch", "-q", "origin"]);
    let nested = f.repo.join("sub");
    std::fs::create_dir_all(&nested).unwrap();
    let root = resolve_root(nested.to_str().unwrap()).unwrap();
    assert!(root.ends_with("repo"));
    assert!(resolve_root(f.dir.path().to_str().unwrap()).is_err());

    let branches = list_branches(&Git::new(&f.repo)).unwrap();
    let names: Vec<(&str, bool)> = branches.iter().map(|b| (b.name.as_str(), b.is_remote)).collect();
    assert!(names.contains(&("develop", false)));
    assert!(names.contains(&("origin/develop", true)));
    assert!(names.contains(&("origin/main", true)));
    assert!(names.iter().all(|(n, _)| !n.ends_with("HEAD") && *n != "origin"));
}

#[test]
fn lists_main_develop_and_releases_first() {
    let f = Fixture::new();
    for b in ["zeta", "alpha", "release/2.3", "develop", "feature/cem-1", "release/2.10", "hotfix/x"] {
        f.git(&["branch", b]);
        f.git(&["push", "-q", "origin", b]);
    }
    f.git(&["fetch", "-q", "origin"]);

    let branches = list_branches(&Git::new(&f.repo)).unwrap();
    let local: Vec<&str> = branches.iter().filter(|b| !b.is_remote).map(|b| b.name.as_str()).collect();
    let remote: Vec<&str> = branches.iter().filter(|b| b.is_remote).map(|b| b.name.as_str()).collect();

    // Releases newest first by version, the rest alphabetical.
    assert_eq!(local, ["main", "develop", "release/2.10", "release/2.3", "alpha", "feature/cem-1", "hotfix/x", "zeta"]);
    assert_eq!(
        remote,
        ["origin/main", "origin/develop", "origin/release/2.10", "origin/release/2.3", "origin/alpha", "origin/feature/cem-1", "origin/hotfix/x", "origin/zeta"]
    );
}

#[test]
fn lists_branch_authors_by_commit_count() {
    let f = develop_fixture();
    let authors = list_authors(&Git::new(&f.repo), "develop").unwrap();
    assert_eq!(
        authors,
        [
            Author { name: "Ana".into(), email: "ana@example.com".into(), commits: 2 },
            Author { name: "Tester".into(), email: "tester@example.com".into(), commits: 2 },
            Author { name: "Bruno".into(), email: "bruno@example.com".into(), commits: 1 },
        ]
    );
    assert!(list_authors(&Git::new(&f.repo), " ").is_err());
}

#[test]
fn filters_by_several_authors_by_email() {
    let f = develop_fixture();
    let q = CommitQuery { authors: vec!["BRUNO@example.com".into(), "ana@example.com".into()], ..query("develop") };
    let subjects: Vec<String> = list_commits(&Git::new(&f.repo), &q).unwrap().commits.into_iter().map(|c| c.subject).collect();
    assert_eq!(subjects, ["OPS-7 add c", "JIRA-2 add b", "JIRA-1 add a"]);
}

#[test]
fn looks_up_pasted_hashes_in_input_order_and_reports_rejects() {
    use cherrypick_masive_lib::commits::lookup_commits;
    let f = develop_fixture();
    let git = Git::new(&f.repo);
    let rev = |r: &str| f.git(&["rev-parse", r]);
    let (b, a, merge) = (rev("develop^1"), rev("develop~2"), rev("develop"));
    let a_short = &a[..7];
    // Mixed separators, a duplicate (short and full), an unknown hash, a ref name and a merge.
    let text = format!("{b}, {a_short}\n{a}; deadbeef main {merge}");

    let found = lookup_commits(&git, &text, PATTERN).unwrap();

    let hashes: Vec<&str> = found.commits.iter().map(|c| c.hash.as_str()).collect();
    assert_eq!(hashes, [b.as_str(), a.as_str()]);
    assert_eq!(found.commits[1].subject, "JIRA-1 add a");
    assert_eq!(found.unknown, ["deadbeef", "main"]);
    assert_eq!(found.merges, [merge[..8].to_string()]);
}

#[test]
fn looking_up_ignores_comments_after_a_hash_sign() {
    use cherrypick_masive_lib::commits::lookup_commits;
    let f = develop_fixture();
    let git = Git::new(&f.repo);
    let (b, a) = (f.git(&["rev-parse", "develop^1"]), f.git(&["rev-parse", "develop~2"]));
    // A txt exported by the app: subjects with hex-looking words must not be read as hashes.
    let text = format!("# picked for release
{a}  # add cafe face (Ana)
{b}#deadbeef
");

    let found = lookup_commits(&git, &text, PATTERN).unwrap();

    let hashes: Vec<&str> = found.commits.iter().map(|c| c.hash.as_str()).collect();
    assert_eq!(hashes, [a.as_str(), b.as_str()]);
    assert!(found.unknown.is_empty(), "{:?}", found.unknown);
}

#[test]
fn finds_which_commits_are_already_in_a_target() {
    use cherrypick_masive_lib::commits::commits_in_target;
    let f = Fixture::new();
    let base = f.git(&["rev-parse", "main"]);
    f.new_branch("develop", "main");
    let same = f.commit("a.txt", "a\n", "add a", "Ana", "2026-02-01T10:00:00");
    let picked = f.commit("b.txt", "b\n", "add b", "Ana", "2026-02-02T10:00:00");
    let missing = f.commit("c.txt", "c\n", "add c", "Ana", "2026-02-03T10:00:00");
    f.new_branch("release", "main");
    // Same patch (patch-id), and a -x pick whose content was changed while resolving.
    f.git(&["cherry-pick", &same]);
    f.git(&["cherry-pick", "-x", "--no-commit", &picked]);
    std::fs::write(f.repo.join("b.txt"), "b changed\n").unwrap();
    f.git(&["add", "b.txt"]);
    common::git_env(&f.repo, &["commit", "-q", "--no-edit"], &[("GIT_EDITOR", "true")]);
    let msg = f.git(&["log", "-1", "--format=%B"]);
    let msg = if msg.contains("cherry picked from") { msg } else { format!("add b\n\n(cherry picked from commit {picked})") };
    f.git(&["commit", "-q", "--amend", "-m", &msg]);

    let hashes = vec![same.clone(), picked.clone(), missing.clone(), base.clone()];
    let found = commits_in_target(&Git::new(&f.repo), &hashes, "release").unwrap();

    assert_eq!(found, [same, picked, base]);
}

/// 900 full hashes do not fit in one Windows command line (32,767 chars), so the
/// lookup must not pass them all to a single git command.
#[test]
fn looks_up_hundreds_of_hashes_at_once() {
    use cherrypick_masive_lib::commits::lookup_commits;
    use std::io::Write;
    use std::process::{Command, Stdio};
    let f = Fixture::new();
    // fast-import writes 900 commits in one process.
    let mut stream = String::new();
    for i in 1..=900 {
        let msg = format!("bulk {i}");
        stream.push_str(&format!(
            "commit refs/heads/bulk\nmark :{i}\ncommitter A <a@example.com> {} +0000\ndata {}\n{msg}\n",
            1_700_000_000 + i,
            msg.len()
        ));
        if i == 1 {
            stream.push_str("from refs/heads/main\n");
        }
        stream.push('\n');
    }
    let mut child = Command::new("git").current_dir(&f.repo).args(["fast-import", "--quiet"]).stdin(Stdio::piped()).spawn().unwrap();
    child.stdin.take().unwrap().write_all(stream.as_bytes()).unwrap();
    assert!(child.wait().unwrap().success());
    let hashes = f.git(&["rev-list", "--max-count=900", "bulk"]);
    assert_eq!(hashes.lines().count(), 900);

    let found = lookup_commits(&Git::new(&f.repo), &hashes, PATTERN).unwrap();

    assert_eq!(found.commits.len(), 900);
    assert!(found.unknown.is_empty());
    let first: Vec<&str> = hashes.lines().take(2).collect();
    assert_eq!([found.commits[0].hash.as_str(), found.commits[1].hash.as_str()], [first[0], first[1]], "input order is kept");
}

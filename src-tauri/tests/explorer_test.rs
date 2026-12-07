mod common;

use cherrypick_masive_lib::explorer::{blame, file_log, list_files, read_file, search_code, search_code_limited, CodeSearchOptions, MAX_CODE_MATCHES};
use cherrypick_masive_lib::git::Git;
use common::Fixture;

/// `develop` (pushed) has two commits on `src/app.ts` by two authors and a binary file.
fn setup() -> (Fixture, String, String) {
    let f = Fixture::new();
    f.new_branch("develop", "main");
    std::fs::create_dir_all(f.repo.join("src/deep/er")).unwrap();
    let first = f.commit("src/app.ts", "one\ntwo\nthree\n", "JIRA-1 add app", "Ana", "2026-02-01T10:00:00");
    let second = f.commit("src/app.ts", "one\nTWO\nthree\nfour\n", "JIRA-2 edit app", "Bruno", "2026-02-02T10:00:00");
    f.commit("src/deep/er/x.json", "{}\n", "add json", "Ana", "2026-02-03T10:00:00");
    std::fs::write(f.repo.join("logo.bin"), b"\x00\x01\x02").unwrap();
    f.git(&["add", "logo.bin"]);
    f.git(&["commit", "-q", "-m", "add binary"]);
    f.git(&["push", "-q", "origin", "develop"]);
    f.checkout("main");
    (f, first, second)
}

#[test]
fn lists_every_file_of_a_branch_without_checking_it_out() {
    let (f, ..) = setup();
    let files = list_files(&Git::new(&f.repo), "origin/develop").unwrap();
    assert_eq!(files, ["base.txt", "logo.bin", "src/app.ts", "src/deep/er/x.json"]);
    assert_eq!(f.git(&["branch", "--show-current"]), "main", "no checkout");
    assert!(list_files(&Git::new(&f.repo), "origin/nope").is_err());
}

#[test]
fn reads_text_and_flags_binary_files() {
    let (f, ..) = setup();
    let git = Git::new(&f.repo);
    let text = read_file(&git, "origin/develop", "src/app.ts").unwrap();
    assert_eq!(text.content.as_deref(), Some("one\nTWO\nthree\nfour\n"));
    assert!(!text.binary && !text.too_large);
    let bin = read_file(&git, "origin/develop", "logo.bin").unwrap();
    assert!(bin.binary && bin.content.is_none());
    let err = read_file(&git, "origin/develop", "missing.txt").unwrap_err();
    assert_eq!(err.to_string(), "file not found: missing.txt");
}

#[test]
fn blame_gives_the_commit_of_every_line() {
    let (f, first, second) = setup();
    let b = blame(&Git::new(&f.repo), "origin/develop", "src/app.ts").unwrap();
    assert_eq!(b.lines, [first.clone(), second.clone(), first.clone(), second.clone()]);
    let c = &b.commits[&second];
    assert_eq!((c.author.as_str(), c.subject.as_str()), ("Bruno", "JIRA-2 edit app"));
    assert!(c.date.starts_with("2026-02-02"), "{}", c.date);
    assert_eq!(b.commits[&first].author, "Ana");
}

#[test]
fn file_history_lists_the_commits_that_touched_it_newest_first() {
    let (f, ..) = setup();
    let log = file_log(&Git::new(&f.repo), "origin/develop", "src/app.ts", r"[A-Z]+-\d+").unwrap();
    let subjects: Vec<&str> = log.iter().map(|c| c.subject.as_str()).collect();
    assert_eq!(subjects, ["JIRA-2 edit app", "JIRA-1 add app"]);
    assert_eq!(log[0].tickets, ["JIRA-2"]);
}

/// Branch `search` (local, not checked out) with code, a binary, an option-like line,
/// a path with spaces and a colon, a non-ASCII line and a very long line. `main` stays
/// checked out and its working copy has a file that also mentions loadPatient.
fn search_setup() -> Fixture {
    let f = Fixture::new();
    f.new_branch("search", "main");
    std::fs::create_dir_all(f.repo.join("src")).unwrap();
    std::fs::create_dir_all(f.repo.join("lib/deep")).unwrap();
    f.commit("src/app.ts", "function loadPatient() {\n  return LoadPatient();\n}\nconst preloadPatient = 1;\n", "app", "Ana", "2026-03-01T10:00:00");
    f.commit("lib/deep/util.cs", "loadPatient\r\nother\r\n", "cs", "Ana", "2026-03-02T10:00:00");
    f.commit("opts.txt", "run --output=x here\n", "opts", "Ana", "2026-03-03T10:00:00");
    f.commit("uni.txt", "ñandú 😀 loadPatient\n", "uni", "Ana", "2026-03-04T10:00:00");
    let long = format!("{}needle{}\n", "x".repeat(1000), "y".repeat(1000));
    f.commit("long.txt", &long, "long", "Ana", "2026-03-05T10:00:00");
    std::fs::write(f.repo.join("logo.bin"), b"\x00\x01loadPatient\x02").unwrap();
    f.git(&["add", "logo.bin"]);
    f.git(&["commit", "-q", "-m", "binary"]);
    // A path with a space and a colon (not creatable on Windows disks), added straight to the index.
    std::fs::write(f.dir.path().join("blob.txt"), "call loadPatient here\n").unwrap();
    let blob = f.git(&["hash-object", "-w", f.dir.path().join("blob.txt").to_str().unwrap()]);
    f.git(&["-c", "core.protectNTFS=false", "update-index", "--add", "--cacheinfo", &format!("100644,{blob},docs/my notes: v1.txt")]);
    f.git(&["commit", "-q", "-m", "odd path"]);
    f.git(&["-c", "core.protectNTFS=false", "checkout", "-q", "main"]);
    std::fs::write(f.repo.join("worktree.txt"), "loadPatient in the working copy\n").unwrap();
    f
}

fn opts() -> CodeSearchOptions {
    CodeSearchOptions::default()
}

fn hits(r: &cherrypick_masive_lib::explorer::CodeSearchResult) -> Vec<(String, u32)> {
    r.matches.iter().map(|m| (m.path.clone(), m.line)).collect()
}

fn owned(list: &[(&str, u32)]) -> Vec<(String, u32)> {
    list.iter().map(|(p, l)| (p.to_string(), *l)).collect()
}

#[test]
fn code_search_finds_a_fixed_string_case_insensitively_on_the_branch_not_the_working_copy() {
    let f = search_setup();
    let r = search_code(&Git::new(&f.repo), "search", "loadpatient", &opts()).unwrap();
    assert_eq!(
        hits(&r),
        owned(&[("docs/my notes: v1.txt", 1), ("lib/deep/util.cs", 1), ("src/app.ts", 1), ("src/app.ts", 2), ("src/app.ts", 4), ("uni.txt", 1)])
    );
    assert!(!r.truncated);
    assert_eq!(r.total_files, 4);
    let first = &r.matches[2];
    assert_eq!(first.text, "function loadPatient() {");
    assert_eq!(first.ranges, [(9, 20)]);
    assert_eq!(first.column, 10);
    assert_eq!(r.matches[3].ranges, [(9, 20)], "LoadPatient matches without match case");
    assert_eq!(r.matches[4].ranges, [(9, 20)], "inside preloadPatient");
    // CRLF files: the CR is not part of the line.
    assert_eq!(r.matches[1].text, "loadPatient");
    assert_eq!(f.git(&["branch", "--show-current"]), "main", "no checkout");
    assert!(!r.matches.iter().any(|m| m.path == "worktree.txt"), "working copy is not searched");
}

#[test]
fn code_search_match_case_whole_word_and_regex() {
    let f = search_setup();
    let git = Git::new(&f.repo);
    let case = search_code(&git, "search", "LoadPatient", &CodeSearchOptions { match_case: true, ..opts() }).unwrap();
    assert_eq!(hits(&case), owned(&[("src/app.ts", 2)]));
    let word = search_code(&git, "search", "loadPatient", &CodeSearchOptions { whole_word: true, ..opts() }).unwrap();
    assert_eq!(
        hits(&word),
        owned(&[("docs/my notes: v1.txt", 1), ("lib/deep/util.cs", 1), ("src/app.ts", 1), ("src/app.ts", 2), ("uni.txt", 1)])
    );
    let re = search_code(&git, "search", r"load\w+\(", &CodeSearchOptions { regex: true, ..opts() }).unwrap();
    assert_eq!(hits(&re), owned(&[("src/app.ts", 1), ("src/app.ts", 2)]));
    assert_eq!(re.matches[0].ranges, [(9, 21)]);
    // Without regex the same text is literal and found nowhere.
    let literal = search_code(&git, "search", r"load\w+\(", &opts()).unwrap();
    assert!(literal.matches.is_empty());
}

#[test]
fn code_search_reports_an_invalid_regex_clearly() {
    let f = search_setup();
    let err = search_code(&Git::new(&f.repo), "search", "(", &CodeSearchOptions { regex: true, ..opts() }).unwrap_err();
    assert!(err.to_string().starts_with("invalid regular expression: "), "{err}");
    assert!(!err.to_string().contains("-e option") && !err.to_string().contains("fatal"), "{err}");
    // The same text as a fixed string is fine.
    assert!(search_code(&Git::new(&f.repo), "search", "(", &opts()).is_ok());
}

#[test]
fn code_search_filters_files_with_include_globs() {
    let f = search_setup();
    let git = Git::new(&f.repo);
    let cs = search_code(&git, "search", "loadPatient", &CodeSearchOptions { include: "*.cs".into(), ..opts() }).unwrap();
    assert_eq!(hits(&cs), owned(&[("lib/deep/util.cs", 1)]), "a bare *.cs matches at any depth");
    let src = search_code(&git, "search", "loadPatient", &CodeSearchOptions { include: "src/**".into(), ..opts() }).unwrap();
    assert_eq!(hits(&src).len(), 3);
    assert!(src.matches.iter().all(|m| m.path == "src/app.ts"));
    let both = search_code(&git, "search", "loadPatient", &CodeSearchOptions { include: " *.cs, uni.txt ".into(), ..opts() }).unwrap();
    assert_eq!(hits(&both), owned(&[("lib/deep/util.cs", 1), ("uni.txt", 1)]));
    let none = search_code(&git, "search", "loadPatient", &CodeSearchOptions { include: "*.java".into(), ..opts() }).unwrap();
    assert!(none.matches.is_empty());
}

#[test]
fn code_search_with_no_match_or_an_empty_query_is_empty() {
    let f = search_setup();
    let git = Git::new(&f.repo);
    for query in ["nothing-like-this", ""] {
        let r = search_code(&git, "search", query, &opts()).unwrap();
        assert!(r.matches.is_empty() && !r.truncated && r.total_files == 0, "{query}");
    }
}

#[test]
fn code_search_is_capped_and_says_so() {
    let f = search_setup();
    let git = Git::new(&f.repo);
    let r = search_code_limited(&git, "search", "loadPatient", &opts(), 2).unwrap();
    assert_eq!(r.matches.len(), 2);
    assert!(r.truncated);
    assert_eq!(r.total_files, 2);
    let exact = search_code_limited(&git, "search", "loadPatient", &opts(), 6).unwrap();
    assert_eq!(exact.matches.len(), 6);
    assert!(!exact.truncated, "exactly the cap is not truncated");
    assert_eq!(MAX_CODE_MATCHES, 2000);
}

#[test]
fn code_search_treats_an_option_like_query_and_rev_safely() {
    let f = search_setup();
    let git = Git::new(&f.repo);
    let r = search_code(&git, "search", "--output=x", &opts()).unwrap();
    assert_eq!(hits(&r), owned(&[("opts.txt", 1)]));
    assert_eq!(r.matches[0].ranges, [(4, 14)]);
    assert!(!f.repo.join("x").exists(), "no file created");
    let err = search_code(&git, "--output=y", "loadPatient", &opts()).unwrap_err();
    assert_eq!(err.to_string(), "unknown commit: --output=y");
    assert!(!f.repo.join("y").exists());
    assert!(search_code(&git, "nope", "loadPatient", &opts()).is_err());
}

#[test]
fn code_search_skips_binary_files_and_handles_odd_paths() {
    let f = search_setup();
    let r = search_code(&Git::new(&f.repo), "search", "loadPatient", &opts()).unwrap();
    assert!(!r.matches.iter().any(|m| m.path == "logo.bin"));
    let odd = r.matches.iter().find(|m| m.path == "docs/my notes: v1.txt").expect("path with space and colon");
    assert_eq!((odd.line, odd.text.as_str()), (1, "call loadPatient here"));
}

#[test]
fn code_search_ranges_are_utf16_offsets_and_long_lines_keep_the_match_visible() {
    let f = search_setup();
    let git = Git::new(&f.repo);
    let r = search_code(&git, "search", "loadPatient", &CodeSearchOptions { include: "uni.txt".into(), ..opts() }).unwrap();
    // "ñandú " is 6 UTF-16 units and the emoji is 2.
    assert_eq!(r.matches[0].ranges, [(9, 20)]);
    assert_eq!(r.matches[0].text_offset, 0);
    let long = search_code(&git, "search", "needle", &opts()).unwrap();
    let m = &long.matches[0];
    assert_eq!(m.ranges, [(1000, 1006)], "ranges are relative to the whole line");
    assert!(m.text.chars().count() <= 500);
    assert!(m.text_offset > 0 && m.cut_end);
    let start = (1000 - m.text_offset) as usize;
    assert_eq!(&m.text[start..start + 6], "needle");
}

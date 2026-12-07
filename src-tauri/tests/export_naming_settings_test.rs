mod common;

use cherrypick_masive_lib::commits::Commit;
use cherrypick_masive_lib::export::{export, to_csv, to_markdown, to_txt, ExportFormat};
use cherrypick_masive_lib::git::Git;
use cherrypick_masive_lib::naming::{render_branch_name, validate_branch_name};
use cherrypick_masive_lib::settings::{Settings, SettingsStore};

fn commit(subject: &str, tickets: &[&str], is_merge: bool) -> Commit {
    Commit {
        hash: "0123456789abcdef0123456789abcdef01234567".into(),
        short_hash: "01234567".into(),
        parents: vec![],
        author_name: "Ana".into(),
        author_email: "ana@example.com".into(),
        date: "2026-02-01T10:00:00+00:00".into(),
        subject: subject.into(),
        body: String::new(),
        tickets: tickets.iter().map(|t| t.to_string()).collect(),
        is_merge,
        already_in_target: false,
    }
}

#[test]
fn csv_has_bom_header_and_quoted_values() {
    let csv = to_csv(&[commit("fix, \"quoted\"", &["JIRA-1", "OPS-2"], false)]).unwrap();
    assert!(csv.starts_with('\u{FEFF}'));
    let lines: Vec<&str> = csv.trim_start_matches('\u{FEFF}').lines().collect();
    // The two empty columns at the end are for teammates' choices.
    assert_eq!(lines[0], "Hash,Date,Author,Email,Subject,Tickets,Merge,Incluir,Comentario");
    assert_eq!(
        lines[1],
        "0123456789abcdef0123456789abcdef01234567,2026-02-01T10:00:00+00:00,Ana,ana@example.com,\"fix, \"\"quoted\"\"\",\"JIRA-1, OPS-2\",no,,"
    );
}

fn xlsx_part(path: &std::path::Path, name: &str) -> String {
    use std::io::Read;
    let mut archive = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    let mut text = String::new();
    archive.by_name(name).unwrap().read_to_string(&mut text).unwrap();
    text
}

fn xlsx_rows(path: &std::path::Path) -> Vec<Vec<String>> {
    use calamine::{open_workbook_auto, Reader};
    let mut workbook = open_workbook_auto(path).unwrap();
    let range = workbook.worksheet_range_at(0).unwrap().unwrap();
    range.rows().map(|r| r.iter().map(|c| c.to_string()).collect()).collect()
}

#[test]
fn xlsx_adds_incluir_with_a_si_no_dropdown_and_comentario() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("h.xlsx");
    let mut second = commit("two", &[], false);
    second.hash = "fedcba9876543210fedcba9876543210fedcba98".into();
    export(&[commit("one", &["JIRA-1"], false), second], ExportFormat::Xlsx, &path).unwrap();

    let rows = xlsx_rows(&path);
    assert_eq!(rows[0], ["Hash", "Date", "Author", "Email", "Subject", "Tickets", "Merge", "Incluir", "Comentario"]);
    assert_eq!(rows.len(), 3);
    assert_eq!(&rows[1][..7], ["0123456789abcdef0123456789abcdef01234567", "2026-02-01T10:00:00+00:00", "Ana", "ana@example.com", "one", "JIRA-1", "no"]);
    assert_eq!(&rows[2][7..], ["", ""], "Incluir and Comentario start empty");

    let sheet = xlsx_part(&path, "xl/worksheets/sheet1.xml");
    assert!(sheet.contains(r#"<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" sqref="H2:H3">"#), "{sheet}");
    assert!(sheet.contains(r#"<formula1>"Si,No"</formula1>"#), "{sheet}");
    assert!(sheet.contains(r#"<autoFilter ref="A1:I3"/>"#), "{sheet}");
    assert!(sheet.contains(r#"state="frozen""#), "the header row is frozen");
}

#[test]
fn xlsx_of_a_selection_has_only_those_commits_in_the_given_order() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("selected.xlsx");
    let mut commits = Vec::new();
    for (i, subject) in ["first", "second", "third"].iter().enumerate() {
        let mut c = commit(subject, &[], false);
        c.hash = format!("{i}{}", &c.hash[1..]);
        commits.push(c);
    }
    let selection = [commits[2].clone(), commits[0].clone()];
    export(&selection, ExportFormat::Xlsx, &path).unwrap();
    let subjects: Vec<String> = xlsx_rows(&path).iter().skip(1).map(|r| r[4].clone()).collect();
    assert_eq!(subjects, ["third", "first"]);
}

#[test]
fn xlsx_with_no_commits_still_has_the_headers() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("empty.xlsx");
    export(&[], ExportFormat::Xlsx, &path).unwrap();
    assert_eq!(xlsx_rows(&path), vec![vec!["Hash", "Date", "Author", "Email", "Subject", "Tickets", "Merge", "Incluir", "Comentario"]]);
    assert!(!xlsx_part(&path, "xl/worksheets/sheet1.xml").contains("dataValidation"));
}

#[test]
fn markdown_escapes_pipes_and_uses_short_hash() {
    let md = to_markdown(&[commit("a | b", &[], true)]);
    let lines: Vec<&str> = md.lines().collect();
    assert_eq!(lines[0], "| Hash | Date | Author | Email | Subject | Tickets | Merge |");
    assert_eq!(lines[1], "|---|---|---|---|---|---|---|");
    assert_eq!(lines[2], "| 01234567 | 2026-02-01T10:00:00+00:00 | Ana | ana@example.com | a \\| b |  | yes |");
}

#[test]
fn txt_lists_full_hashes_with_subject_and_author_as_comments() {
    let mut second = commit("JIRA-2 # not a comment start", &[], false);
    second.hash = "fedcba9876543210fedcba9876543210fedcba98".into();
    second.author_name = "Bruno".into();
    let txt = to_txt(&[commit("JIRA-1 fix", &[], false), second]);
    assert_eq!(
        txt,
        "0123456789abcdef0123456789abcdef01234567  # JIRA-1 fix (Ana)
fedcba9876543210fedcba9876543210fedcba98  # JIRA-2 # not a comment start (Bruno)
"
    );
}

#[test]
fn writes_each_format_to_disk() {
    let dir = tempfile::tempdir().unwrap();
    let commits = [commit("one", &["JIRA-1"], false)];
    for (format, name) in [(ExportFormat::Csv, "h.csv"), (ExportFormat::Markdown, "h.md"), (ExportFormat::Xlsx, "h.xlsx"), (ExportFormat::Txt, "h.txt")] {
        let path = dir.path().join(name);
        export(&commits, format, &path).unwrap();
        let bytes = std::fs::read(&path).unwrap();
        assert!(!bytes.is_empty(), "{name} is empty");
        if format == ExportFormat::Xlsx {
            assert_eq!(&bytes[..2], b"PK", "xlsx is a zip archive");
        }
    }
}

#[test]
fn renders_branch_templates() {
    let tickets = vec!["JIRA-9".to_string()];
    assert_eq!(
        render_branch_name("cherry-pick/{target}/{date}", "origin/release/1.x", &tickets, "20261025", "0930"),
        "cherry-pick/release/1.x/20261025"
    );
    assert_eq!(
        render_branch_name("cherry-pick/{target}/{date}-{time}", "origin/release/1.x", &tickets, "20261025", "0930"),
        "cherry-pick/release/1.x/20261025-0930"
    );
    assert_eq!(render_branch_name("{ticket}-to-{target}", "release", &tickets, "d", "t"), "JIRA-9-to-release");
    // A missing ticket leaves no empty segment or dangling separator.
    assert_eq!(render_branch_name("cp/{ticket}/{target}", "origin/main", &[], "d", "t"), "cp/main");
    assert_eq!(render_branch_name("cp/{target}-{ticket}", "main", &[], "d", "t"), "cp/main");
}

#[test]
fn validates_branch_names_with_git() {
    let f = common::Fixture::new();
    let git = Git::new(&f.repo);
    assert!(validate_branch_name(&git, "cherry-pick/release/1.x").is_ok());
    for bad in ["", "  ", "bad..name", "with space", "end.lock"] {
        assert!(validate_branch_name(&git, bad).is_err(), "{bad:?} should be invalid");
    }
}

#[test]
fn settings_default_roundtrip_and_recents() {
    let dir = tempfile::tempdir().unwrap();
    let store = SettingsStore::new(dir.path().join("nested").join("settings.json"));
    let mut settings = store.load();
    assert_eq!(settings, Settings::default());
    assert_eq!(settings.ticket_pattern, r"[A-Z]+-\d+");
    assert_eq!(settings.language, "auto");
    assert_eq!(settings.branch_template, "cherry-pick/{target}/{date}-{time}");

    for i in 0..12 {
        settings.add_recent(&format!("C:/repo{i}"));
    }
    settings.add_recent("c:/REPO5");
    assert_eq!(settings.recent_repos.len(), 10);
    assert_eq!(settings.recent_repos[0], "c:/REPO5");
    assert_eq!(settings.recent_repos.iter().filter(|r| r.eq_ignore_ascii_case("c:/repo5")).count(), 1);

    store.save(&settings).unwrap();
    assert_eq!(store.load(), settings);
}

#[test]
fn settings_written_before_language_existed_still_load() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.json");
    std::fs::write(&path, r#"{"recentRepos":["C:/r"],"ticketPattern":"X-\\d+","branchTemplate":"b/{date}","editorCommand":"code"}"#).unwrap();
    let settings = SettingsStore::new(path).load();
    assert_eq!(settings.recent_repos, ["C:/r"]);
    assert_eq!(settings.branch_template, "b/{date}", "a saved template is kept");
    assert_eq!(settings.explorer_branch, "origin/develop");
    assert_eq!(settings.language, "auto");
    assert!(settings.ignore_cr_at_eol, "line endings are ignored by default");
    assert!(settings.open_repos.is_empty(), "no repository tabs before they existed");
    assert_eq!(settings.active_repo, None);
}

#[test]
fn open_repo_tabs_round_trip_without_duplicates() {
    let dir = tempfile::tempdir().unwrap();
    let store = SettingsStore::new(dir.path().join("settings.json"));
    let mut settings = store.load();
    settings.add_recent("C:/kept");
    settings.set_open_repos(
        &["C:/a".to_string(), "c:\\A\\".to_string(), "C:/b".to_string()],
        Some("c:\\B"),
    );
    assert_eq!(settings.open_repos, ["C:/a", "C:/b"]);
    assert_eq!(settings.active_repo.as_deref(), Some("C:/b"), "the active tab is stored as it is listed");
    store.save(&settings).unwrap();
    let loaded = store.load();
    assert_eq!(loaded, settings);
    assert_eq!(loaded.recent_repos, ["C:/kept"], "tabs do not touch the recent list");

    settings.set_open_repos(&["C:/a".to_string()], Some("C:/closed"));
    assert_eq!(settings.active_repo, None, "an active repo that is not open is dropped");
    settings.set_open_repos(&[], None);
    assert!(settings.open_repos.is_empty());
}

#[test]
fn the_old_default_template_gains_the_time() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.json");
    std::fs::write(&path, r#"{"recentRepos":[],"ticketPattern":"X-\d+","branchTemplate":"cherry-pick/{target}/{date}","editorCommand":"code"}"#).unwrap();
    assert_eq!(SettingsStore::new(path).load().branch_template, "cherry-pick/{target}/{date}-{time}");
}

#[test]
fn set_open_repos_keeps_other_settings_and_drops_foreign_active() {
    let mut s = Settings { ticket_pattern: r"X-\d+".into(), ..Settings::default() };
    s.set_open_repos(&[r"C:\a".into(), "c:/A/".into(), r"C:\b".into()], Some(r"C:\z"));
    assert_eq!(s.open_repos, vec![r"C:\a".to_string(), r"C:\b".to_string()]);
    assert_eq!(s.active_repo, None);
    assert_eq!(s.ticket_pattern, r"X-\d+");
}

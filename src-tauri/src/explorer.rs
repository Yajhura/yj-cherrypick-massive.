//! Reads a branch's files straight from git (no checkout) for the Files tab: the file
//! list, a file's content, its blame and its history.

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read};
use std::process::{Command, Stdio};

use chrono::{DateTime, FixedOffset};
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};

use crate::commits::{log_format, parse_log, ticket_regex, Commit};
use crate::error::{AppError, AppResult};
use crate::git::{hide_console, Git};
use crate::history::{blob, commit_id};

/// Commits listed in a file's history; enough to scroll through, cheap to load.
const MAX_FILE_LOG: usize = 500;

/// Every file path of `rev`, sorted as git lists them.
pub fn list_files(git: &Git, rev: &str) -> AppResult<Vec<String>> {
    let commit = commit_id(git, rev)?;
    let out = git.run(&["ls-tree", "-r", "-z", "--name-only", "--full-tree", &commit])?;
    Ok(out.split('\0').filter(|p| !p.is_empty()).map(String::from).collect())
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileContent {
    /// None for binary or too large files.
    pub content: Option<String>,
    pub binary: bool,
    pub too_large: bool,
}

pub fn read_file(git: &Git, rev: &str, path: &str) -> AppResult<FileContent> {
    let commit = commit_id(git, rev)?;
    let (text, binary, too_large) = blob(git, &commit, path)?.ok_or_else(|| AppError::Invalid(format!("file not found: {path}")))?;
    Ok(FileContent { content: (!binary && !too_large).then_some(text), binary, too_large })
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BlameCommit {
    pub author: String,
    /// Author date, ISO 8601 with the author's offset.
    pub date: String,
    pub subject: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Blame {
    /// The commit of each line, in line order.
    pub lines: Vec<String>,
    pub commits: HashMap<String, BlameCommit>,
}

fn iso_date(epoch: &str, tz: &str) -> String {
    let secs: i64 = epoch.parse().unwrap_or(0);
    // `+0130` -> seconds east of UTC.
    let offset = tz
        .get(1..)
        .and_then(|d| Some(d.get(..2)?.parse::<i32>().ok()? * 3600 + d.get(2..4)?.parse::<i32>().ok()? * 60))
        .map(|s| if tz.starts_with('-') { -s } else { s })
        .and_then(FixedOffset::east_opt)
        .unwrap_or_else(|| FixedOffset::east_opt(0).expect("zero offset"));
    DateTime::from_timestamp(secs, 0).map(|d| d.with_timezone(&offset).to_rfc3339()).unwrap_or_default()
}

/// `git blame --porcelain`: each line starts with `<hash> <orig> <final> [count]`; the
/// first time a commit appears its author, time and summary follow.
pub fn blame(git: &Git, rev: &str, path: &str) -> AppResult<Blame> {
    let commit = commit_id(git, rev)?;
    let out = git.run(&["blame", "--porcelain", &commit, "--", path])?;
    let mut lines = Vec::new();
    let mut commits: HashMap<String, BlameCommit> = HashMap::new();
    let mut current = String::new();
    let (mut time, mut tz) = (String::new(), String::new());
    for line in out.lines() {
        if line.starts_with('\t') {
            lines.push(current.clone());
            continue;
        }
        let (key, value) = line.split_once(' ').unwrap_or((line, ""));
        if key.len() == 40 && key.chars().all(|c| c.is_ascii_hexdigit()) {
            current = key.to_string();
            continue;
        }
        let entry = commits.entry(current.clone()).or_insert_with(|| BlameCommit { author: String::new(), date: String::new(), subject: String::new() });
        match key {
            "author" => entry.author = value.to_string(),
            "author-time" => time = value.to_string(),
            "author-tz" => {
                tz = value.to_string();
                entry.date = iso_date(&time, &tz);
            }
            "summary" => entry.subject = value.to_string(),
            _ => {}
        }
    }
    Ok(Blame { lines, commits })
}

/// Commits that touched `path` on `rev`, newest first, following renames.
pub fn file_log(git: &Git, rev: &str, path: &str, ticket_pattern: &str) -> AppResult<Vec<Commit>> {
    let re = ticket_regex(ticket_pattern)?;
    let commit = commit_id(git, rev)?;
    let max = format!("--max-count={MAX_FILE_LOG}");
    let out = git.run(&["log", &log_format(), &max, "--follow", &commit, "--", path])?;
    Ok(parse_log(&out, &re))
}

/// Matching lines returned by one code search; past this the result is truncated.
pub const MAX_CODE_MATCHES: usize = 2000;
/// Longest line text sent to the UI, in characters; longer lines are cut around the match.
const MAX_MATCH_TEXT: usize = 500;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CodeSearchOptions {
    pub match_case: bool,
    pub whole_word: bool,
    /// False: the query is a fixed string.
    pub regex: bool,
    /// Comma-separated path globs, e.g. `*.cs, src/**`; a glob without `/` matches at any depth.
    pub include: String,
}

/// One matching line. Offsets are UTF-16 code units (JavaScript string indices).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CodeMatch {
    pub path: String,
    /// 1-based line number.
    pub line: u32,
    /// 1-based column (UTF-16) of the first match in the line.
    pub column: u32,
    /// `[start, end)` of every match, relative to the whole line (UTF-16).
    pub ranges: Vec<(u32, u32)>,
    /// The line, cut to about 500 characters around the first match when longer.
    pub text: String,
    /// Where `text` starts in the line (UTF-16); 0 when the start was not cut.
    pub text_offset: u32,
    /// The line goes on after `text`.
    pub cut_end: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CodeSearchResult {
    pub matches: Vec<CodeMatch>,
    /// More lines matched than were returned.
    pub truncated: bool,
    /// Files among the returned matches.
    pub total_files: usize,
}

/// Searches the content of every text file of `rev` (no checkout) with `git grep`.
pub fn search_code(git: &Git, rev: &str, query: &str, options: &CodeSearchOptions) -> AppResult<CodeSearchResult> {
    search_code_limited(git, rev, query, options, MAX_CODE_MATCHES)
}

/// [`search_code`] with a custom cap on the matching lines.
pub fn search_code_limited(git: &Git, rev: &str, query: &str, options: &CodeSearchOptions, limit: usize) -> AppResult<CodeSearchResult> {
    let commit = commit_id(git, rev)?;
    if query.is_empty() {
        return Ok(CodeSearchResult { matches: Vec::new(), truncated: false, total_files: 0 });
    }
    let highlighter = highlighter(query, options);
    // PCRE when git has it (closest to what users expect from a regex), else extended POSIX.
    let engines: &[&str] = if options.regex { &["-P", "-E"] } else { &["-F"] };
    let mut last_err = None;
    for engine in engines {
        match grep(git, &commit, query, options, engine, limit, highlighter.as_ref()) {
            Err(GrepError::NoPcre(e)) => last_err = Some(e),
            Err(GrepError::App(e)) => return Err(e),
            Ok(result) => return Ok(result),
        }
    }
    Err(last_err.unwrap_or_else(|| AppError::Invalid("invalid regular expression: unsupported".into())))
}

enum GrepError {
    /// This git was built without PCRE: try the next engine.
    NoPcre(AppError),
    App(AppError),
}

/// The query as a Rust regex, used only to find the match ranges in each line git returns.
fn highlighter(query: &str, options: &CodeSearchOptions) -> Option<Regex> {
    let pattern = if options.regex { query.to_string() } else { regex::escape(query) };
    RegexBuilder::new(&pattern).case_insensitive(!options.match_case).build().ok()
}

/// `*.cs` -> `:(glob)**/*.cs`; `src/**` -> `:(glob)src/**`.
fn pathspecs(include: &str) -> Vec<String> {
    include
        .split(',')
        .map(str::trim)
        .filter(|g| !g.is_empty())
        .map(|g| {
            let g = g.trim_start_matches("./");
            if g.contains('/') { format!(":(glob){}", g.trim_start_matches('/')) } else { format!(":(glob)**/{g}") }
        })
        .collect()
}

fn grep(git: &Git, commit: &str, query: &str, options: &CodeSearchOptions, engine: &str, limit: usize, re: Option<&Regex>) -> Result<CodeSearchResult, GrepError> {
    let mut args: Vec<String> = ["grep", "-n", "--column", "-I", "--null", "--no-color", engine].iter().map(|s| s.to_string()).collect();
    if !options.match_case {
        args.push("-i".into());
    }
    if options.whole_word {
        args.push("-w".into());
    }
    // After -e the query is always the pattern, never an option.
    args.extend(["-e".into(), query.to_string(), commit.to_string(), "--".into()]);
    args.extend(pathspecs(&options.include));

    // Same global settings as `Git::output`, but streamed so a broad query stops at the cap.
    let mut cmd = Command::new("git");
    cmd.current_dir(git.dir())
        .args(["-c", "core.quotepath=false", "-c", "color.ui=never", "-c", "core.longpaths=true"])
        .args(&args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C")
        .env("LANG", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    hide_console(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| GrepError::App(AppError::GitMissing(e.to_string())))?;
    let mut stderr = child.stderr.take().expect("piped stderr");
    let err_reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stderr.read_to_end(&mut buf);
        String::from_utf8_lossy(&buf).into_owned()
    });
    let mut reader = BufReader::new(child.stdout.take().expect("piped stdout"));
    let prefix = format!("{commit}:");
    let mut matches = Vec::new();
    let mut truncated = false;
    let mut read_err = None;
    loop {
        match read_record(&mut reader) {
            Ok(None) => break,
            Ok(Some(record)) => {
                if matches.len() == limit {
                    truncated = true;
                    break;
                }
                matches.push(to_match(record, &prefix, re, options.whole_word));
            }
            Err(e) => {
                read_err = Some(e);
                break;
            }
        }
    }
    if truncated {
        let _ = child.kill();
    }
    drop(reader);
    let status = child.wait().map_err(|e| GrepError::App(e.into()))?;
    let stderr = err_reader.join().unwrap_or_default();
    if let Some(e) = read_err {
        return Err(GrepError::App(e.into()));
    }
    // Exit 1 is "no match"; a killed grep was stopped on purpose.
    if !truncated && !status.success() && status.code() != Some(1) {
        let detail = stderr.trim().trim_start_matches("fatal: ").to_string();
        let err = if detail.contains("Perl-compatible") || detail.contains("USE_LIBPCRE") {
            return Err(GrepError::NoPcre(AppError::Invalid(format!("invalid regular expression: {detail}"))));
        } else if options.regex && detail.starts_with("-e option") {
            // e.g. "-e option, '(': missing closing parenthesis"
            let reason = detail.strip_prefix(&format!("-e option, '{query}': ")).unwrap_or(&detail);
            AppError::Invalid(format!("invalid regular expression: {reason}"))
        } else {
            AppError::Git { args: args.join(" "), stderr: stderr.trim().to_string() }
        };
        return Err(GrepError::App(err));
    }
    let total_files = matches.iter().map(|m: &CodeMatch| m.path.as_str()).collect::<HashSet<_>>().len();
    Ok(CodeSearchResult { matches, truncated, total_files })
}

struct Record {
    path: Vec<u8>,
    line: u32,
    /// git's 1-based byte column of the first match.
    column: usize,
    text: Vec<u8>,
}

/// One `--null` record: `<commit>:<path>\0<line>\0<column>\0<text>\n`. Reading the path up
/// to NUL keeps spaces, colons and even newlines in paths intact.
fn read_record(reader: &mut impl BufRead) -> std::io::Result<Option<Record>> {
    let mut field = |delim: u8| -> std::io::Result<Option<Vec<u8>>> {
        let mut buf = Vec::new();
        if reader.read_until(delim, &mut buf)? == 0 {
            return Ok(None);
        }
        if buf.last() == Some(&delim) {
            buf.pop();
        }
        Ok(Some(buf))
    };
    let Some(path) = field(0)? else { return Ok(None) };
    let number = |b: Option<Vec<u8>>| b.and_then(|b| String::from_utf8_lossy(&b).trim().parse::<usize>().ok()).unwrap_or(0);
    let line = number(field(0)?);
    let column = number(field(0)?);
    let mut text = field(b'\n')?.unwrap_or_default();
    if text.last() == Some(&b'\r') {
        text.pop();
    }
    Ok(Some(Record { path, line: line as u32, column, text }))
}

fn is_word_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// UTF-16 length of `s`.
fn utf16_len(s: &str) -> u32 {
    s.chars().map(|c| c.len_utf16() as u32).sum()
}

fn to_match(record: Record, prefix: &str, re: Option<&Regex>, whole_word: bool) -> CodeMatch {
    let path = String::from_utf8_lossy(&record.path);
    let path = path.strip_prefix(prefix).unwrap_or(&path).to_string();
    let line = String::from_utf8_lossy(&record.text).into_owned();
    // Byte ranges in `line`, filtered like git's -w: no word character right before or after.
    let mut bytes: Vec<(usize, usize)> = re
        .map(|re| {
            re.find_iter(&line)
                .filter(|m| !m.is_empty())
                .filter(|m| {
                    !whole_word || (!line[..m.start()].chars().next_back().is_some_and(is_word_char) && !line[m.end()..].chars().next().is_some_and(is_word_char))
                })
                .map(|m| (m.start(), m.end()))
                .collect()
        })
        .unwrap_or_default();
    if bytes.is_empty() && record.column > 0 {
        // The highlighter could not reproduce git's match: mark at least where git found it.
        let start = String::from_utf8_lossy(&record.text[..(record.column - 1).min(record.text.len())]).len().min(line.len());
        if line.is_char_boundary(start) {
            bytes.push((start, start));
        }
    }
    let ranges: Vec<(u32, u32)> = bytes.iter().filter(|(a, b)| a < b).map(|&(a, b)| (utf16_len(&line[..a]), utf16_len(&line[..b]))).collect();
    let first = bytes.first().map(|&(a, _)| a).unwrap_or(0);
    let column = utf16_len(&line[..first]) + 1;

    // Cut long lines to a window around the first match.
    let chars = line.chars().count();
    let (text, text_offset, cut_end) = if chars <= MAX_MATCH_TEXT {
        (line, 0, false)
    } else {
        let first_char = line[..first].chars().count();
        let start = first_char.saturating_sub(MAX_MATCH_TEXT / 5).min(chars - MAX_MATCH_TEXT);
        let start_byte = line.char_indices().nth(start).map(|(i, _)| i).unwrap_or(0);
        let end_byte = line.char_indices().nth(start + MAX_MATCH_TEXT).map(|(i, _)| i).unwrap_or(line.len());
        let offset = utf16_len(&line[..start_byte]);
        (line[start_byte..end_byte].to_string(), offset, end_byte < line.len())
    };
    CodeMatch { path, line: record.line, column, ranges, text, text_offset, cut_end }
}

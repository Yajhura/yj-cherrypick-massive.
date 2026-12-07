//! Reads a spreadsheet where teammates marked which commits to pick ("Import choices").
//! Only the cells are read, as text; finding the hash and decision columns is the UI's job.

use std::path::Path;

use calamine::{open_workbook_auto, Data, Reader};
use serde::Serialize;

use crate::error::{AppError, AppResult};

/// Data rows read at most; a list of commits to pick is far smaller.
pub const MAX_ROWS: usize = 20_000;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChoiceSheet {
    /// Cells of the first used row.
    pub headers: Vec<String>,
    /// Following rows, each as wide as the widest row (missing cells are "").
    pub rows: Vec<Vec<String>>,
    /// 1-based spreadsheet row of the headers; data row `i` is row `header_row + 1 + i`.
    pub header_row: u32,
    /// More than [`MAX_ROWS`] data rows; the rest were not read.
    pub truncated: bool,
}

/// Reads the first worksheet of an Excel workbook, or a CSV, as text: booleans are
/// TRUE/FALSE and numbers are written without a trailing ".0".
pub fn read_choices(path: &Path) -> AppResult<ChoiceSheet> {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.display().to_string());
    let ext = path.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    let fail = |e: &dyn std::fmt::Display| AppError::Invalid(format!("could not read {name}: {e}"));
    let (first_row, table) = match ext.as_str() {
        "csv" | "txt" => {
            let bytes = std::fs::read(path).map_err(|e| fail(&e))?;
            (0, read_csv(&bytes).map_err(|e| fail(&e))?)
        }
        "xlsx" | "xlsm" | "xls" | "xlsb" | "ods" => {
            // calamine reports a missing file as a format error; say what happened instead.
            std::fs::metadata(path).map_err(|e| fail(&e))?;
            let mut workbook = open_workbook_auto(path).map_err(|e| fail(&e))?;
            let range = workbook
                .worksheet_range_at(0)
                .ok_or_else(|| AppError::Invalid(format!("{name} has no worksheets")))?
                .map_err(|e| fail(&e))?;
            let first_row = range.start().map_or(0, |(row, _)| row);
            (first_row, range.rows().map(|r| r.iter().map(cell_text).collect()).collect())
        }
        _ => return Err(AppError::Invalid(format!("{name} is not an Excel (.xlsx) or CSV file"))),
    };
    Ok(to_sheet(first_row, table))
}

fn cell_text(cell: &Data) -> String {
    match cell {
        Data::Bool(true) => "TRUE".into(),
        Data::Bool(false) => "FALSE".into(),
        Data::Float(f) if f.fract() == 0.0 && f.abs() < 1e15 => format!("{}", *f as i64),
        other => other.to_string(),
    }
}

/// Header = first non-empty row; trailing empty rows are dropped; rows are capped and padded.
fn to_sheet(first_row: u32, mut table: Vec<Vec<String>>) -> ChoiceSheet {
    let blank = |r: &Vec<String>| r.iter().all(|c| c.trim().is_empty());
    let skip = table.iter().take_while(|r| blank(r)).count();
    while table.last().is_some_and(blank) {
        table.pop();
    }
    let mut rows = table.into_iter().skip(skip);
    let Some(mut headers) = rows.next() else {
        return ChoiceSheet { headers: Vec::new(), rows: Vec::new(), header_row: 0, truncated: false };
    };
    let mut data: Vec<Vec<String>> = rows.by_ref().take(MAX_ROWS).collect();
    let truncated = rows.next().is_some();
    let width = data.iter().map(Vec::len).chain([headers.len()]).max().unwrap_or(0);
    headers.resize(width, String::new());
    for row in &mut data {
        row.resize(width, String::new());
    }
    ChoiceSheet { headers, rows: data, header_row: first_row + skip as u32 + 1, truncated }
}

/// UTF-8 (with or without BOM) or, when that fails, Windows-1252 as Excel saves "CSV" in Spanish.
fn decode(bytes: &[u8]) -> String {
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    match std::str::from_utf8(bytes) {
        Ok(text) => text.to_string(),
        Err(_) => bytes.iter().map(|&b| windows_1252(b)).collect(),
    }
}

fn windows_1252(b: u8) -> char {
    const HIGH: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8D}', 'Ž', '\u{8F}',
        '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9D}', 'ž', 'Ÿ',
    ];
    match b {
        0x80..=0x9F => HIGH[(b - 0x80) as usize],
        _ => b as char,
    }
}

/// The separator of the first line among comma, semicolon and tab (outside quotes).
fn delimiter(text: &str) -> u8 {
    let mut counts = [(b',', 0), (b';', 0), (b'\t', 0)];
    let mut quoted = false;
    for c in text.chars() {
        if !quoted && (c == '\n' || c == '\r') {
            break;
        }
        if c == '"' {
            quoted = !quoted;
        } else if !quoted {
            for (d, n) in &mut counts {
                if c as u32 == *d as u32 {
                    *n += 1;
                }
            }
        }
    }
    counts.iter().max_by_key(|(_, n)| *n).filter(|(_, n)| *n > 0).map_or(b',', |(d, _)| *d)
}

fn read_csv(bytes: &[u8]) -> Result<Vec<Vec<String>>, csv::Error> {
    let text = decode(bytes);
    let mut reader = csv::ReaderBuilder::new()
        .has_headers(false)
        .flexible(true)
        .delimiter(delimiter(&text))
        .from_reader(text.as_bytes());
    let mut table = Vec::new();
    for record in reader.records() {
        table.push(record?.iter().map(String::from).collect());
        // The header, the cap and one more row to know the file was truncated.
        if table.len() > MAX_ROWS + 1 {
            break;
        }
    }
    Ok(table)
}

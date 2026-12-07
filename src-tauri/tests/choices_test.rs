use cherrypick_masive_lib::choices::{read_choices, MAX_ROWS};
use rust_xlsxwriter::Workbook;

fn strings(values: &[&str]) -> Vec<String> {
    values.iter().map(|v| v.to_string()).collect()
}

#[test]
fn reads_the_first_worksheet_of_an_xlsx_as_text() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Ana.xlsx");
    let mut workbook = Workbook::new();
    let sheet = workbook.add_worksheet();
    for (col, header) in ["Hash", "Subject", "Incluir", "Comentario", "¿Va?", "Puntos"].iter().enumerate() {
        sheet.write_string(0, col as u16, *header).unwrap();
    }
    // Row 2: text everywhere.
    sheet.write_string(1, 0, "0123456789abcdef0123456789abcdef01234567").unwrap();
    sheet.write_string(1, 1, "fix login").unwrap();
    sheet.write_string(1, 2, "Si").unwrap();
    sheet.write_string(1, 4, "sí ✅").unwrap();
    sheet.write_number(1, 5, 2.5).unwrap();
    // Row 3: an Excel cell checkbox is a boolean; an all-digit short hash is stored as a number.
    sheet.write_number(2, 0, 1234567.0).unwrap();
    sheet.write_boolean(2, 2, false).unwrap();
    sheet.write_boolean(2, 4, true).unwrap();
    sheet.write_number(2, 5, 3.0).unwrap();
    // Row 4: only a hash, every other cell empty.
    sheet.write_string(3, 0, "abcdef1").unwrap();
    // A second worksheet is ignored.
    workbook.add_worksheet().write_string(0, 0, "Other").unwrap();
    workbook.save(&path).unwrap();

    let sheet = read_choices(&path).unwrap();
    assert_eq!(sheet.headers, strings(&["Hash", "Subject", "Incluir", "Comentario", "¿Va?", "Puntos"]));
    assert_eq!(sheet.header_row, 1);
    assert!(!sheet.truncated);
    assert_eq!(
        sheet.rows,
        vec![
            strings(&["0123456789abcdef0123456789abcdef01234567", "fix login", "Si", "", "sí ✅", "2.5"]),
            strings(&["1234567", "", "FALSE", "", "TRUE", "3"]),
            strings(&["abcdef1", "", "", "", "", ""]),
        ]
    );
}

#[test]
fn the_header_is_the_first_used_row() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("late.xlsx");
    let mut workbook = Workbook::new();
    let sheet = workbook.add_worksheet();
    sheet.write_string(2, 1, "Hash").unwrap();
    sheet.write_string(2, 2, "Va").unwrap();
    sheet.write_string(3, 1, "abcdef1").unwrap();
    sheet.write_string(3, 2, "x").unwrap();
    workbook.save(&path).unwrap();

    let sheet = read_choices(&path).unwrap();
    assert_eq!(sheet.header_row, 3, "row numbers follow Excel's");
    assert_eq!(sheet.headers, strings(&["Hash", "Va"]));
    assert_eq!(sheet.rows, vec![strings(&["abcdef1", "x"])]);
}

#[test]
fn reads_a_csv_with_bom_crlf_quotes_and_semicolons() {
    let dir = tempfile::tempdir().unwrap();
    let comma = dir.path().join("luis.csv");
    std::fs::write(
        &comma,
        "\u{FEFF}Hash,Subject,Incluir,Comentario\r\nabcdef1,\"fix, \"\"quoted\"\"\",Si,\r\n1234567,plain,No,\"two\r\nlines\"\r\n\r\n",
    )
    .unwrap();
    let sheet = read_choices(&comma).unwrap();
    assert_eq!(sheet.headers, strings(&["Hash", "Subject", "Incluir", "Comentario"]));
    assert_eq!(sheet.header_row, 1);
    assert_eq!(
        sheet.rows,
        vec![
            strings(&["abcdef1", "fix, \"quoted\"", "Si", ""]),
            strings(&["1234567", "plain", "No", "two\r\nlines"]),
        ],
        "trailing blank lines are dropped"
    );

    // Spanish Excel saves "CSV" with semicolons and in Windows-1252.
    let semicolon = dir.path().join("ana.csv");
    let mut bytes = b"Hash;Va\r\nabcdef1;S".to_vec();
    bytes.push(0xED); // í in Windows-1252
    bytes.extend_from_slice(b"\r\nabcdef2;No\r\n");
    std::fs::write(&semicolon, bytes).unwrap();
    let sheet = read_choices(&semicolon).unwrap();
    assert_eq!(sheet.headers, strings(&["Hash", "Va"]));
    assert_eq!(sheet.rows, vec![strings(&["abcdef1", "Sí"]), strings(&["abcdef2", "No"])]);
}

#[test]
fn short_rows_are_padded_to_the_widest_row() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("ragged.csv");
    std::fs::write(&path, "Hash,Va\nabcdef1\nabcdef2,si,extra\n").unwrap();
    let sheet = read_choices(&path).unwrap();
    assert_eq!(sheet.headers, strings(&["Hash", "Va", ""]));
    assert_eq!(sheet.rows, vec![strings(&["abcdef1", "", ""]), strings(&["abcdef2", "si", "extra"])]);
}

#[test]
fn rows_are_capped() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("big.csv");
    let mut text = String::from("Hash,Va\n");
    for i in 0..MAX_ROWS + 5 {
        text.push_str(&format!("{i:07x},si\n"));
    }
    std::fs::write(&path, text).unwrap();
    let sheet = read_choices(&path).unwrap();
    assert_eq!(sheet.rows.len(), MAX_ROWS);
    assert!(sheet.truncated);
    assert_eq!(sheet.rows[0], strings(&["0000000", "si"]));
}

#[test]
fn missing_corrupt_and_unsupported_files_give_a_clear_error() {
    let dir = tempfile::tempdir().unwrap();
    let missing = dir.path().join("nope.xlsx");
    let err = read_choices(&missing).unwrap_err().to_string();
    assert!(err.starts_with("could not read nope.xlsx:"), "{err}");

    let corrupt = dir.path().join("broken.xlsx");
    std::fs::write(&corrupt, b"this is not a workbook").unwrap();
    let err = read_choices(&corrupt).unwrap_err().to_string();
    assert!(err.starts_with("could not read broken.xlsx:"), "{err}");

    let pdf = dir.path().join("choices.pdf");
    std::fs::write(&pdf, b"%PDF").unwrap();
    let err = read_choices(&pdf).unwrap_err().to_string();
    assert_eq!(err, "choices.pdf is not an Excel (.xlsx) or CSV file");

    let empty = dir.path().join("empty.csv");
    std::fs::write(&empty, "").unwrap();
    let sheet = read_choices(&empty).unwrap();
    assert!(sheet.headers.is_empty() && sheet.rows.is_empty());
}

import { test } from "node:test";
import assert from "node:assert/strict";
import type { CodeMatch } from "./api.ts";
import { flattenRows, groupByFile, moveCursor, splitHighlights, summaryOf, textRanges } from "./codeSearchModel.ts";

const m = (path: string, line: number, text = "x", ranges: [number, number][] = [[0, 1]], textOffset = 0): CodeMatch => ({
  path,
  line,
  column: (ranges[0]?.[0] ?? 0) + 1,
  ranges,
  text,
  textOffset,
  cutEnd: false,
});

const sample = [m("src/a.ts", 1), m("src/a.ts", 7), m("b.cs", 3), m("src/a.ts", 9)];

test("matches are grouped by file in order of appearance, with their count", () => {
  const groups = groupByFile(sample);
  assert.deepEqual(
    groups.map((g) => [g.path, g.matches.map((x) => x.line)]),
    [
      ["src/a.ts", [1, 7, 9]],
      ["b.cs", [3]],
    ],
  );
  assert.deepEqual(groupByFile([]), []);
});

test("rows for keyboard navigation list each file then its matches, skipping collapsed files", () => {
  const groups = groupByFile(sample);
  const rows = flattenRows(groups, new Set());
  assert.deepEqual(
    rows.map((r) => (r.kind === "file" ? `F ${r.path} ${r.count}` : `M ${r.match.path}:${r.match.line}`)),
    ["F src/a.ts 3", "M src/a.ts:1", "M src/a.ts:7", "M src/a.ts:9", "F b.cs 1", "M b.cs:3"],
  );
  const collapsed = flattenRows(groups, new Set(["src/a.ts"]));
  assert.deepEqual(
    collapsed.map((r) => (r.kind === "file" ? `F ${r.path}` : `M ${r.match.line}`)),
    ["F src/a.ts", "F b.cs", "M 3"],
  );
});

test("the cursor moves within the rows and stays put at the ends", () => {
  assert.equal(moveCursor(0, 1, 5), 1);
  assert.equal(moveCursor(4, 1, 5), 4);
  assert.equal(moveCursor(0, -1, 5), 0);
  assert.equal(moveCursor(-1, 1, 5), 0, "from the input the first row gets the cursor");
  assert.equal(moveCursor(9, -1, 5), 3, "a stale cursor is clamped first");
  assert.equal(moveCursor(0, 1, 0), -1, "no rows, no cursor");
});

test("the summary picks the wording for its counts and flags a truncated result", () => {
  assert.deepEqual(summaryOf({ matches: [], truncated: false, totalFiles: 0 }), { key: "codeSearch.noResults", results: 0, files: 0, truncated: false });
  assert.deepEqual(summaryOf({ matches: [m("a", 1)], truncated: false, totalFiles: 1 }), { key: "codeSearch.summary1", results: 1, files: 1, truncated: false });
  assert.deepEqual(summaryOf({ matches: [m("a", 1), m("a", 2)], truncated: false, totalFiles: 1 }), {
    key: "codeSearch.summaryFiles1",
    results: 2,
    files: 1,
    truncated: false,
  });
  assert.deepEqual(summaryOf({ matches: sample, truncated: true, totalFiles: 2 }), { key: "codeSearch.summary", results: 4, files: 2, truncated: true });
});

test("highlight ranges are shifted into the shown text and clipped to it", () => {
  assert.deepEqual(textRanges(m("a", 1, "function loadPatient() {", [[9, 20]])), [[9, 20]]);
  // The text starts at offset 800 of a long line; a match cut by the window is clipped.
  const long = m("a", 1, "y".repeat(500), [[790, 805], [900, 906], [1400, 1410]], 800);
  assert.deepEqual(textRanges(long), [[0, 5], [100, 106]]);
});

test("a line splits into plain and highlighted pieces using UTF-16 offsets", () => {
  assert.deepEqual(splitHighlights("ab foo cd foo", [[3, 6], [10, 13]]), [
    { text: "ab ", hit: false },
    { text: "foo", hit: true },
    { text: " cd ", hit: false },
    { text: "foo", hit: true },
  ]);
  // "ñandú 😀 " is 9 UTF-16 units: the emoji counts as 2, as in JavaScript strings.
  assert.deepEqual(splitHighlights("ñandú 😀 loadPatient", [[9, 20]]), [
    { text: "ñandú 😀 ", hit: false },
    { text: "loadPatient", hit: true },
  ]);
  assert.deepEqual(splitHighlights("abc", []), [{ text: "abc", hit: false }]);
  assert.deepEqual(splitHighlights("abc", [[2, 1], [5, 9]]), [{ text: "abc", hit: false }], "empty or outside ranges are ignored");
});

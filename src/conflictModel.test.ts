import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compareCells,
  compareRuns,
  compareStops,
  compareSummary,
  conflictCells,
  conflictRows,
  conflictRuns,
  conflictSides,
  currentFileRuns,
  findHits,
  hitRows,
  markSorted,
  rangesByCell,
  type Hit,
} from "./conflictModel.ts";
import { buildRows, markRanges, parseHunks, toSplit, type Range, type Segment } from "./diffModel.ts";

const file = [
  "header", //               1
  "<<<<<<< HEAD", //         2
  "target a", //             3
  "target b", //             4
  "=======", //              5
  "incoming a", //           6
  ">>>>>>> abc1234 (JIRA-1 edit)", // 7
  "middle", //               8
  "<<<<<<< HEAD", //         9
  "||||||| base", //         10
  "old", //                  11
  "=======", //              12
  "new\r", //                13
  ">>>>>>> abc1234", //      14
  "footer", //               15
].join("\n");

test("common lines appear on both sides and each block pairs target with incoming lines", () => {
  const { rows, blocks } = conflictRows(file);
  assert.deepEqual(blocks, [
    { index: 0, markerLine: 2 },
    { index: 1, markerLine: 9 },
  ]);
  assert.deepEqual(rows[0], { kind: "same", line: 1, text: "header" });
  assert.deepEqual(rows.slice(1, 3), [
    { kind: "conflict", block: 0, left: { line: 3, text: "target a" }, right: { line: 6, text: "incoming a" } },
    { kind: "conflict", block: 0, left: { line: 4, text: "target b" }, right: null },
  ]);
  assert.deepEqual(rows[3], { kind: "same", line: 8, text: "middle" });
  // diff3 style: the base section is not shown; an empty target side pads with null.
  assert.deepEqual(rows[4], { kind: "conflict", block: 1, left: null, right: { line: 13, text: "new" } });
  assert.deepEqual(rows[5], { kind: "same", line: 15, text: "footer" });
  assert.equal(rows.length, 6);
});

test("a file without markers is all common lines and has no blocks", () => {
  const { rows, blocks } = conflictRows("a\r\nb\n");
  assert.deepEqual(blocks, []);
  assert.deepEqual(rows, [
    { kind: "same", line: 1, text: "a" },
    { kind: "same", line: 2, text: "b" },
  ]);
});

test("an unterminated block keeps its lines on the side they belong to", () => {
  const { rows, blocks } = conflictRows("<<<<<<< HEAD\nmine\n=======\ntheirs");
  assert.deepEqual(blocks, [{ index: 0, markerLine: 1 }]);
  assert.deepEqual(rows, [{ kind: "conflict", block: 0, left: { line: 2, text: "mine" }, right: { line: 4, text: "theirs" } }]);
});

test("each side of the conflict view is its own coherent text, for highlighting", () => {
  const { rows } = conflictRows(file);
  const { left, right } = conflictSides(rows);
  assert.deepEqual(
    left.map((l) => l.line),
    [1, 3, 4, 8, 15],
  );
  assert.deepEqual(
    right.map((l) => l.text),
    ["header", "incoming a", "middle", "new", "footer"],
  );
});

test("search is case-insensitive, finds every match per cell and counts mirrored cells once", () => {
  const hits = findHits(
    [
      { row: "1", keys: ["1|L", "1|R"], text: "Foo foo" },
      { row: "2", keys: ["2|L"], text: "bar" },
      { row: "2", keys: ["2|R"], text: "xFOO" },
    ],
    "foo",
  );
  assert.deepEqual(hits, [
    { row: "1", keys: ["1|L", "1|R"], start: 0, end: 3 },
    { row: "1", keys: ["1|L", "1|R"], start: 4, end: 7 },
    { row: "2", keys: ["2|R"], start: 1, end: 4 },
  ]);
  assert.deepEqual(findHits([{ row: "1", keys: ["k"], text: "abc" }], ""), []);
  // Overlapping text: matches do not overlap.
  assert.deepEqual(
    findHits([{ row: "1", keys: ["k"], text: "aaaa" }], "aa").map((h) => [h.start, h.end]),
    [
      [0, 2],
      [2, 4],
    ],
  );
  const ranges = rangesByCell(hits);
  assert.deepEqual(ranges.get("1|L"), [
    [0, 3],
    [4, 7],
  ]);
  assert.deepEqual(ranges.get("1|R"), ranges.get("1|L"));
  assert.deepEqual(ranges.get("2|R"), [[1, 4]]);
  assert.equal(ranges.get("2|L"), undefined);
});

test("conflict view cells: common lines are one cell on both sides, block sides are separate", () => {
  const { rows } = conflictRows(file);
  const cells = conflictCells(rows);
  assert.deepEqual(cells.slice(0, 4), [
    { row: "0", keys: ["0|L", "0|R"], text: "header" },
    { row: "1", keys: ["1|L"], text: "target a" },
    { row: "1", keys: ["1|R"], text: "incoming a" },
    { row: "2", keys: ["2|L"], text: "target b" },
  ]);
  assert.deepEqual(cells[5], { row: "4", keys: ["4|R"], text: "new" });
});

test("compare cells and summary come from the split diff of target vs commit", () => {
  const hunks = parseHunks(["@@ -1,3 +1,4 @@", " same", "-old", "+new", "+extra", " end"].join("\n"));
  const split = toSplit(buildRows(hunks, null, new Map()));
  assert.deepEqual(compareCells(split), [
    { row: "0:0", keys: ["0:0|L", "0:0|R"], text: "same" },
    { row: "0:1", keys: ["0:1|L"], text: "old" },
    { row: "0:1", keys: ["0:1|R"], text: "new" },
    { row: "0:3", keys: ["0:3|R"], text: "extra" },
    { row: "0:4", keys: ["0:4|L", "0:4|R"], text: "end" },
  ]);
  assert.deepEqual(compareSummary(hunks), { onlyTarget: 1, onlyCommit: 2 });
  assert.deepEqual(compareSummary([]), { onlyTarget: 0, onlyCommit: 0 });
  // A file missing in the target: every line is only in the commit.
  assert.deepEqual(compareSummary(parseHunks("@@ -0,0 +1,2 @@\n+a\n+b\n")), { onlyTarget: 0, onlyCommit: 2 });
});

// Target a b c d e f i j k l (10 lines), commit a B c f g h i JK l (9 lines): b changed,
// d-e removed, g-h added, j-k replaced by one line (a changed pair plus a target-only line).
const comparePatch = [
  "@@ -1,10 +1,9 @@",
  " a", //         0:0  ctx
  "-b", //         0:1  del  paired with +B
  "+B", //        0:2
  " c", //         0:3  ctx
  "-d", //         0:4  only target
  "-e", //         0:5  only target
  " f", //         0:6  ctx
  "+g", //         0:7  only commit
  "+h", //         0:8  only commit
  " i", //         0:9  ctx
  "-j", //         0:10 paired with +JK
  "-k", //         0:11 only target
  "+JK", //       0:12
  " l", //         0:13 ctx
].join("\n");

test("compare ruler runs: only in target, only in commit and changed pairs, merged and with their line numbers", () => {
  const split = toSplit(buildRows(parseHunks(comparePatch), null, new Map()));
  assert.deepEqual(compareRuns(split), [
    { kind: "changed", firstRow: "0:1", lastRow: "0:1", from: 2, to: 2 },
    { kind: "onlyTarget", firstRow: "0:4", lastRow: "0:5", from: 4, to: 5 },
    { kind: "onlyCommit", firstRow: "0:7", lastRow: "0:8", from: 5, to: 6 },
    { kind: "changed", firstRow: "0:10", lastRow: "0:10", from: 8, to: 8 },
    { kind: "onlyTarget", firstRow: "0:11", lastRow: "0:11", from: 9, to: 9 },
  ]);
  // Consecutive changed pairs merge into one run.
  const changed = toSplit(buildRows(parseHunks("@@ -1,2 +1,2 @@\n-a\n-b\n+A\n+B\n"), null, new Map()));
  assert.deepEqual(compareRuns(changed), [{ kind: "changed", firstRow: "0:0", lastRow: "0:1", from: 1, to: 2 }]);
  // Runs of the same kind separated by a hidden gap stay apart.
  const gapped = toSplit(buildRows(parseHunks("@@ -1,1 +1,2 @@\n a\n+b\n@@ -20,1 +21,2 @@\n+c\n z\n"), Array.from({ length: 30 }, (_, i) => `l${i}`), new Map()));
  assert.deepEqual(
    compareRuns(gapped).map((r) => [r.kind, r.firstRow, r.lastRow]),
    [
      ["onlyCommit", "0:1", "0:1"],
      ["onlyCommit", "1:0", "1:0"],
    ],
  );
  // A file without changes has no runs.
  const same = toSplit(buildRows(parseHunks("@@ -1,2 +1,2 @@\n a\n b\n"), null, new Map()));
  assert.deepEqual(compareRuns(same), []);
  assert.deepEqual(compareRuns([]), []);
});

test("compare change stops: one per block of consecutive changed rows, at the row the split view renders", () => {
  const hunks = parseHunks(comparePatch);
  const stops = compareStops(hunks);
  assert.deepEqual(stops, ["0:1", "0:4", "0:7", "0:10"]);
  // Every stop is a row id of the split view.
  const ids = new Set(toSplit(buildRows(hunks, null, new Map())).map((r) => (r.type === "pair" ? r.id : "")));
  for (const id of stops) assert.ok(ids.has(id), id);
  assert.deepEqual(compareStops([]), []);
  assert.deepEqual(compareStops(parseHunks("@@ -1,2 +1,2 @@\n a\n b\n")), []);
});

test("conflict ruler runs: one run per block over the rows of the conflict view", () => {
  const { rows } = conflictRows(file);
  assert.deepEqual(conflictRuns(rows), [
    { kind: "conflict", firstRow: "1", lastRow: "2", from: 3, to: 6 },
    { kind: "conflict", firstRow: "4", lastRow: "4", from: 13, to: 13 },
  ]);
  // Two blocks back to back stay two runs.
  const adjacent = conflictRows("<<<<<<< a\nx\n=======\ny\n>>>>>>> b\n<<<<<<< a\nz\n=======\nw\n>>>>>>> b\n");
  assert.deepEqual(
    conflictRuns(adjacent.rows).map((r) => [r.firstRow, r.lastRow]),
    [
      ["0", "0"],
      ["1", "1"],
    ],
  );
  assert.deepEqual(conflictRuns(conflictRows("a\nb\n").rows), []);
});

test("current file ruler runs: from each <<<<<<< marker line to its >>>>>>> line", () => {
  assert.deepEqual(currentFileRuns(file), [
    { kind: "conflict", firstRow: "2", lastRow: "7", from: 2, to: 7 },
    { kind: "conflict", firstRow: "9", lastRow: "14", from: 9, to: 14 },
  ]);
  // An unterminated block runs to the last line; CRLF files are read the same.
  assert.deepEqual(currentFileRuns("a\r\n<<<<<<< HEAD\r\nmine\r\n=======\r\n"), [{ kind: "conflict", firstRow: "2", lastRow: "4", from: 2, to: 4 }]);
  assert.deepEqual(currentFileRuns("a\nb\n"), []);
  assert.deepEqual(currentFileRuns(""), []);
});

test("hit rows: the rows of the hits in order, each once", () => {
  const hit = (row: string, start: number): Hit => ({ row, keys: [`${row}|L`], start, end: start + 1 });
  assert.deepEqual(hitRows([hit("1", 0), hit("1", 4), hit("3", 0), hit("7", 2), hit("7", 5)]), ["1", "3", "7"]);
  assert.deepEqual(hitRows([]), []);
});

test("ranges by cell are built in linear time and can be capped", () => {
  const text = "a".repeat(50_000);
  const hits = findHits([{ row: "1", keys: ["1|L", "1|R"], text }], "a");
  assert.equal(hits.length, 50_000);
  const began = performance.now();
  const ranges = rangesByCell(hits);
  const elapsed = performance.now() - began;
  const left = ranges.get("1|L")!;
  assert.equal(left.length, 50_000);
  assert.deepEqual(left[0], [0, 1]);
  assert.deepEqual(left[49_999], [49_999, 50_000]);
  assert.ok(left.every(([a, b], i) => a === i && b === i + 1));
  assert.deepEqual(ranges.get("1|R"), left);
  // Copying the array per hit takes seconds here; building it with push takes a few ms.
  assert.ok(elapsed < 1000, `${elapsed} ms`);
  // Only the first `limit` hits are marked.
  const capped = rangesByCell(hits, 5_000);
  assert.equal(capped.get("1|L")!.length, 5_000);
  assert.deepEqual(capped.get("1|L")![4_999], [4_999, 5_000]);
  assert.equal(rangesByCell(hits, 0).size, 0);
});

test("markSorted marks sorted ranges exactly like markRanges, in one pass", () => {
  const segs: Segment[] = [
    { text: "const ", cls: "hljs-keyword" },
    { text: "total", cls: "" },
    { text: " = ", cls: "" },
    { text: "\"a total\"", cls: "hljs-string" },
    { text: ";", cls: "" },
  ];
  const cases: Range[][] = [
    [],
    [[0, 1]],
    [[6, 11]],
    [[2, 8], [9, 10], [11, 17]],
    [[0, 21]],
    [[3, 4], [4, 5], [20, 21]],
    [[5, 6], [6, 7]],
  ];
  for (const ranges of cases) assert.deepEqual(markSorted(segs, ranges), markRanges(segs, ranges), JSON.stringify(ranges));
  // Every non-overlapping sorted set of ranges over a short text.
  const text: Segment[] = [
    { text: "ab", cls: "x" },
    { text: "cd", cls: "" },
    { text: "e", cls: "x" },
  ];
  const all = (from: number): Range[][] => {
    const out: Range[][] = [[]];
    for (let a = from; a < 5; a++) for (let b = a + 1; b <= 5; b++) for (const rest of all(b)) out.push([[a, b], ...rest]);
    return out;
  };
  for (const ranges of all(0)) assert.deepEqual(markSorted(text, ranges), markRanges(text, ranges), JSON.stringify(ranges));
  assert.deepEqual(markSorted([], [[0, 1]]), []);
  // A long line with many hits stays linear.
  const long: Segment[] = [{ text: "a".repeat(20_000), cls: "" }];
  const many: Range[] = Array.from({ length: 10_000 }, (_, i) => [i * 2, i * 2 + 1]);
  const marked = markSorted(long, many);
  assert.equal(marked.length, 20_000);
  assert.ok(marked.every((p, i) => p.changed === (i % 2 === 0) && p.text === "a"));
});

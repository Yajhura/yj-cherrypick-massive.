import { test } from "node:test";
import assert from "node:assert/strict";
import { compareCells, compareSummary, conflictCells, conflictRows, conflictSides, findHits, rangesByCell } from "./conflictModel.ts";
import { buildRows, parseHunks, toSplit } from "./diffModel.ts";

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

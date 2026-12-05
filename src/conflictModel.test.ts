import { test } from "node:test";
import assert from "node:assert/strict";
import { conflictRows } from "./conflictModel.ts";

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

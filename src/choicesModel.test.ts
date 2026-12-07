import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addVotes,
  badgeOf,
  detectColumns,
  inListOrder,
  isHashLike,
  notInList,
  parseDecision,
  readDecisions,
  summarize,
  toCheck,
  votesTitle,
  type ChoiceSheet,
} from "./choicesModel.ts";

const H1 = "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const H2 = "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const H3 = "3333333ccccccccccccccccccccccccccccccccc";
const H4 = "4444444ddddddddddddddddddddddddddddddddd";

function commit(hash: string) {
  return { hash, shortHash: hash.slice(0, 8), subject: `subject ${hash.slice(0, 3)}` };
}

function sheet(headers: string[], rows: string[][]): ChoiceSheet {
  return { headers, rows, headerRow: 1, truncated: false };
}

test("yes, no, empty and unrecognized tokens ignore case, accents and spaces", () => {
  for (const v of ["si", "Sí", " SI ", "s", "Yes", "y", "x", "X", "ok", "OK", "1", "TRUE", "verdadero", "Verdadero", "✓", "✔", "✔️", "☑", "✅"]) {
    assert.equal(parseDecision(v), "yes", v);
  }
  for (const v of ["no", "NO", " No ", "n", "0", "FALSE", "falso", "✗", "✘", "☐", "❌"]) {
    assert.equal(parseDecision(v), "no", v);
  }
  for (const v of ["", "   "]) assert.equal(parseDecision(v), "empty", JSON.stringify(v));
  for (const v of ["maybe", "si, luego", "2", "nop"]) assert.equal(parseDecision(v), "unrecognized", v);
});

test("a hash is 7 to 40 hex characters", () => {
  assert.equal(isHashLike("abcdef1"), true);
  assert.equal(isHashLike(" ABCDEF1234 "), true);
  assert.equal(isHashLike(H1), true);
  assert.equal(isHashLike("abcdef"), false);
  assert.equal(isHashLike(H1 + "0"), false);
  assert.equal(isHashLike("abcdefg"), false);
});

test("our export: the Hash header and a filled Incluir column are taken without asking", () => {
  const s = sheet(
    ["Hash", "Date", "Author", "Email", "Subject", "Tickets", "Merge", "Incluir", "Comentario"],
    [
      [H1, "d", "Ana", "a@x", "s", "", "no", "Si", ""],
      [H2, "d", "Ana", "a@x", "s", "", "no", "", "later"],
    ],
  );
  const d = detectColumns(s);
  assert.equal(d.hash, 0);
  assert.equal(d.decision, 7);
  assert.equal(d.ambiguous, false);
});

test("a teammate's own column is found when Incluir is empty; standard columns never are", () => {
  const s = sheet(
    ["HASH", "Merge", "Incluir", "Va?"],
    [
      [H1, "no", "", "✅"],
      [H2, "yes", "", "x"],
      [H3, "no", "", ""],
    ],
  );
  const d = detectColumns(s);
  assert.equal(d.hash, 0, "header match is case-insensitive");
  assert.equal(d.decision, 3);
  assert.deepEqual(d.decisionCandidates, [3, 2], "an empty Incluir is still offered, last");
  assert.equal(d.ambiguous, false);
});

test("without a Hash header, the column of hash-shaped values is the hash", () => {
  const s = sheet(
    ["Commit", "Who", "OK?"],
    [
      [H1.slice(0, 7), "Ana", "si"],
      [H2, "Luis", "no"],
      ["", "", ""],
    ],
  );
  const d = detectColumns(s);
  assert.equal(d.hash, 0);
  assert.equal(d.decision, 2);
  assert.equal(d.ambiguous, false);
});

test("several yes/no columns, or none, ask the user", () => {
  const two = detectColumns(sheet(["Hash", "Ana", "Luis"], [[H1, "si", "no"], [H2, "no", "si"]]));
  assert.equal(two.hash, 0);
  assert.equal(two.decision, null);
  assert.deepEqual(two.decisionCandidates, [1, 2]);
  assert.equal(two.ambiguous, true);

  const none = detectColumns(sheet(["Hash", "Notes"], [[H1, "looks fine"], [H2, "risky"]]));
  assert.equal(none.decision, null);
  assert.deepEqual(none.decisionCandidates, []);
  assert.equal(none.ambiguous, true);

  const noHash = detectColumns(sheet(["Ticket", "Va"], [["PAY-1", "si"]]));
  assert.equal(noHash.hash, null);
  assert.equal(noHash.ambiguous, true);
});

test("mostly yes/no: a few odd values still make a decision column", () => {
  const rows = [
    [H1, "si"],
    [H2, "no"],
    [H3, "x"],
    [H4, "si"],
    ["abcdef5", "ver luego"],
  ];
  assert.equal(detectColumns(sheet(["Hash", "Decision"], rows)).decision, 1);
  const mostlyText = [
    [H1, "si"],
    [H2, "pending review"],
    [H3, "ask Ana"],
  ];
  assert.equal(detectColumns(sheet(["Hash", "Decision"], mostlyText)).decision, null);
});

test("rows carry their spreadsheet row number; rows without a hash are skipped", () => {
  const s = { headers: ["Hash", "Va"], rows: [[H1, "Si"], ["", "si"], [` ${H2} `, "maybe"]], headerRow: 3, truncated: false };
  assert.deepEqual(readDecisions(s, 0, 1), [
    { row: 4, hash: H1, raw: "Si", decision: "yes" },
    { row: 6, hash: H2, raw: "maybe", decision: "unrecognized" },
  ]);
});

test("the summary counts commits by answer and lists odd values and unknown hashes", () => {
  const rows = [
    { row: 2, hash: H1.slice(0, 7).toUpperCase(), raw: "Si", decision: "yes" as const },
    { row: 3, hash: H1, raw: "x", decision: "yes" as const },
    { row: 4, hash: H2, raw: "No", decision: "no" as const },
    { row: 5, hash: H3.slice(0, 10), raw: "", decision: "empty" as const },
    { row: 6, hash: H4, raw: "later", decision: "unrecognized" as const },
    { row: 7, hash: "deadbee", raw: "si", decision: "yes" as const },
    { row: 8, hash: "not-a-hash", raw: "si", decision: "yes" as const },
    { row: 9, hash: "9999999", raw: "si", decision: "yes" as const },
  ];
  const lookup = { commits: [commit(H1), commit(H2), commit(H3), commit(H4)], unknown: ["deadbee"], merges: ["99999990"] };
  const s = summarize("Ana.xlsx", rows, lookup);
  assert.equal(s.file, "Ana.xlsx");
  assert.deepEqual(s.yes.map((c) => c.hash), [H1], "the same commit twice counts once");
  assert.deepEqual(s.no.map((c) => c.hash), [H2]);
  assert.equal(s.empty, 1);
  assert.deepEqual(s.unrecognized, [{ row: 6, value: "later" }]);
  assert.deepEqual(s.notFound, [
    { row: 7, hash: "deadbee" },
    { row: 8, hash: "not-a-hash" },
  ]);
  assert.deepEqual(s.merges, [{ row: 9, hash: "9999999" }]);
});

test("yes wins over no inside one file", () => {
  const rows = [
    { row: 2, hash: H1, raw: "no", decision: "no" as const },
    { row: 3, hash: H1, raw: "si", decision: "yes" as const },
  ];
  const s = summarize("a.csv", rows, { commits: [commit(H1)], unknown: [], merges: [] });
  assert.deepEqual(s.yes.map((c) => c.hash), [H1]);
  assert.deepEqual(s.no, []);
});

test("applying checks the yes commits not already selected and never the no ones", () => {
  const s = summarize(
    "Ana.xlsx",
    [
      { row: 2, hash: H1, raw: "si", decision: "yes" },
      { row: 3, hash: H2, raw: "si", decision: "yes" },
      { row: 4, hash: H3, raw: "no", decision: "no" },
    ],
    { commits: [commit(H1), commit(H2), commit(H3)], unknown: [], merges: [] },
  );
  assert.deepEqual(toCheck(s, new Set([H2, H3])).map((c) => c.hash), [H1], "H3 stays as the user left it");
});

test("several files: checked when one says yes, flagged when another says no", () => {
  const ana = summarize("Ana.xlsx", [
    { row: 2, hash: H1, raw: "Si", decision: "yes" },
    { row: 3, hash: H2, raw: "Si", decision: "yes" },
    { row: 4, hash: H3, raw: "No", decision: "no" },
  ], { commits: [commit(H1), commit(H2), commit(H3)], unknown: [], merges: [] });
  const luis = summarize("Luis.xlsx", [
    { row: 2, hash: H1, raw: "No", decision: "no" },
    { row: 3, hash: H2, raw: "x", decision: "yes" },
    { row: 4, hash: H3, raw: "no", decision: "no" },
  ], { commits: [commit(H1), commit(H2), commit(H3)], unknown: [], merges: [] });
  const votes = addVotes(addVotes(new Map(), ana), luis);

  const h1 = badgeOf(votes.get(H1));
  assert.deepEqual(h1?.chosenBy, ["Ana.xlsx"]);
  assert.equal(h1?.disagreement, true);
  assert.equal(votesTitle(votes.get(H1) ?? [], "Si", "No"), "Ana.xlsx: Si, Luis.xlsx: No");

  const h2 = badgeOf(votes.get(H2));
  assert.deepEqual(h2?.chosenBy, ["Ana.xlsx", "Luis.xlsx"]);
  assert.equal(h2?.disagreement, false);

  assert.equal(badgeOf(votes.get(H3)), null, "nobody chose it: no badge");
  assert.equal(badgeOf(undefined), null);
});

test("a no first and a yes later is a disagreement too; re-importing a file replaces its votes", () => {
  const no = summarize("Luis.xlsx", [{ row: 2, hash: H1, raw: "no", decision: "no" }], { commits: [commit(H1)], unknown: [], merges: [] });
  const yes = summarize("Ana.xlsx", [{ row: 2, hash: H1, raw: "si", decision: "yes" }], { commits: [commit(H1)], unknown: [], merges: [] });
  let votes = addVotes(addVotes(new Map(), no), yes);
  assert.equal(badgeOf(votes.get(H1))?.disagreement, true);

  const luisAgain = summarize("Luis.xlsx", [{ row: 2, hash: H1, raw: "si", decision: "yes" }], { commits: [commit(H1)], unknown: [], merges: [] });
  votes = addVotes(votes, luisAgain);
  assert.deepEqual(votes.get(H1), [
    { file: "Ana.xlsx", decision: "yes" },
    { file: "Luis.xlsx", decision: "yes" },
  ]);
  assert.equal(badgeOf(votes.get(H1))?.disagreement, false);
});

test("chosen commits outside the list are the selected yes commits not visible", () => {
  const votes = addVotes(
    new Map(),
    summarize(
      "Ana.xlsx",
      [
        { row: 2, hash: H1, raw: "si", decision: "yes" },
        { row: 3, hash: H2, raw: "si", decision: "yes" },
        { row: 4, hash: H3, raw: "no", decision: "no" },
        { row: 5, hash: H4, raw: "si", decision: "yes" },
      ],
      { commits: [commit(H1), commit(H2), commit(H3), commit(H4)], unknown: [], merges: [] },
    ),
  );
  // H4 was unchecked by the user afterwards: it no longer counts.
  assert.deepEqual(notInList(votes, new Set([H1, H2, H3]), new Set([H1])), [H2]);
});

test("selected commits export in list order, then those outside the list in selection order", () => {
  const [a, b, c, d] = [commit(H1), commit(H2), commit(H3), commit(H4)];
  assert.deepEqual(inListOrder([d, c, a], [a, b, c]).map((x) => x.hash), [H1, H3, H4]);
  assert.deepEqual(inListOrder([], [a, b]), []);
});

/**
 * "Import choices": a teammate gets the exported xlsx, marks the commits to pick, and the
 * file comes back. This finds the hash and decision columns, reads every answer and merges
 * the answers of several files. Pure, so it is tested without the UI.
 */

/** The first worksheet as text, as `read_choices` returns it. */
export interface ChoiceSheet {
  headers: string[];
  rows: string[][];
  /** 1-based spreadsheet row of the headers. */
  headerRow: number;
  truncated: boolean;
}

export type Decision = "yes" | "no" | "empty" | "unrecognized";

/** Lowercase, without accents, spaces or emoji variation selectors. */
function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f\ufe0f]/g, "")
    .replace(/\s+/g, "")
    .toLowerCase();
}

const YES = new Set(["si", "s", "yes", "y", "x", "ok", "1", "true", "verdadero", "✓", "✔", "☑", "✅"]);
const NO = new Set(["no", "n", "0", "false", "falso", "✗", "✘", "☐", "❌"]);

/** The answer of one cell; an empty cell is no answer, not a no. */
export function parseDecision(value: string): Decision {
  const v = normalize(value);
  if (v === "") return "empty";
  if (YES.has(v)) return "yes";
  if (NO.has(v)) return "no";
  return "unrecognized";
}

export function isHashLike(value: string): boolean {
  return /^[0-9a-f]{7,40}$/i.test(value.trim());
}

/** Columns of our own export: never a teammate's decision column. */
const EXPORT_HEADERS = new Set(["hash", "date", "author", "email", "subject", "tickets", "merge", "incluir", "comentario"]);

/** Share of non-empty values that must look right for a column to count. */
const MOSTLY = 0.8;

function column(sheet: ChoiceSheet, index: number): string[] {
  return sheet.rows.map((r) => (r[index] ?? "").trim()).filter((v) => v !== "");
}

function mostly(values: string[], test: (v: string) => boolean): boolean {
  return values.length > 0 && values.filter(test).length / values.length >= MOSTLY;
}

const isAnswer = (v: string) => {
  const d = parseDecision(v);
  return d === "yes" || d === "no";
};

export interface Detection {
  /** The hash column when it is clear, else null. */
  hash: number | null;
  /** The decision column when it is clear, else null. */
  decision: number | null;
  /** Columns that could be the hash, best first: for the picker. */
  hashCandidates: number[];
  /** Columns that could be the decision, best first: for the picker. */
  decisionCandidates: number[];
  /** The user must pick the columns. */
  ambiguous: boolean;
}

/**
 * Hash: a "Hash" header, else the only column of hash-shaped values. Decision: our
 * "Incluir" column when it has answers, else the only non-standard column of yes/no values.
 */
export function detectColumns(sheet: ChoiceSheet): Detection {
  const headers = sheet.headers.map(normalize);
  const indexes = headers.map((_, i) => i);

  const named = headers.indexOf("hash");
  const shaped = indexes.filter((i) => i !== named && mostly(column(sheet, i), isHashLike));
  const hashCandidates = named >= 0 ? [named, ...shaped] : shaped;
  const hash = named >= 0 ? named : shaped.length === 1 ? shaped[0] : null;

  const incluir = headers.indexOf("incluir");
  const answered = incluir >= 0 && column(sheet, incluir).length > 0;
  const custom = indexes.filter((i) => i !== hash && !EXPORT_HEADERS.has(headers[i]) && mostly(column(sheet, i), isAnswer));
  const decisionCandidates = answered ? [incluir, ...custom] : incluir >= 0 ? [...custom, incluir] : custom;
  const decision = answered ? incluir : custom.length === 1 ? custom[0] : null;

  return { hash, decision, hashCandidates, decisionCandidates, ambiguous: hash === null || decision === null };
}

export interface ChoiceRow {
  /** Spreadsheet row number, as the teammate sees it. */
  row: number;
  hash: string;
  raw: string;
  decision: Decision;
}

/** Every row with a hash, with its answer. */
export function readDecisions(sheet: ChoiceSheet, hashCol: number, decisionCol: number): ChoiceRow[] {
  const out: ChoiceRow[] = [];
  sheet.rows.forEach((r, i) => {
    const hash = (r[hashCol] ?? "").trim();
    if (!hash) return;
    const raw = (r[decisionCol] ?? "").trim();
    out.push({ row: sheet.headerRow + 1 + i, hash, raw, decision: parseDecision(raw) });
  });
  return out;
}

/** Hashes to resolve in the repo, once each; anything not hash-shaped is simply not found. */
export function lookupTokens(rows: ChoiceRow[]): string[] {
  return [...new Set(rows.filter((r) => isHashLike(r.hash)).map((r) => r.hash.toLowerCase()))];
}

interface Lookup<C> {
  commits: C[];
  unknown: string[];
  merges: string[];
}

export interface ChoiceSummary<C extends { hash: string } = { hash: string }> {
  file: string;
  /** Commits marked yes (in sheet order, once each): they get checked. */
  yes: C[];
  /** Commits marked no and never yes in this file. */
  no: C[];
  /** Commits without any answer. */
  empty: number;
  unrecognized: { row: number; value: string }[];
  notFound: { row: number; hash: string }[];
  /** Merge commits, which cannot be cherry-picked. */
  merges: { row: number; hash: string }[];
}

const RANK: Record<Decision, number> = { yes: 3, no: 2, unrecognized: 1, empty: 0 };

/** Resolves each row with what `lookup_commits` found; in one file a yes wins over a no. */
export function summarize<C extends { hash: string }>(file: string, rows: ChoiceRow[], lookup: Lookup<C>): ChoiceSummary<C> {
  const byPrefix = new Map<string, C[]>();
  for (const c of lookup.commits) {
    const key = c.hash.slice(0, 7).toLowerCase();
    byPrefix.set(key, [...(byPrefix.get(key) ?? []), c]);
  }
  const unknown = new Set(lookup.unknown.map((u) => u.toLowerCase()));
  const best = new Map<string, { commit: C; decision: Decision }>();
  const summary: ChoiceSummary<C> = { file, yes: [], no: [], empty: 0, unrecognized: [], notFound: [], merges: [] };

  for (const r of rows) {
    const token = r.hash.toLowerCase();
    const commit = isHashLike(token) ? byPrefix.get(token.slice(0, 7))?.find((c) => c.hash.toLowerCase().startsWith(token)) : undefined;
    if (!commit) {
      if (isHashLike(token) && !unknown.has(token)) summary.merges.push({ row: r.row, hash: r.hash });
      else summary.notFound.push({ row: r.row, hash: r.hash });
      continue;
    }
    if (r.decision === "unrecognized") summary.unrecognized.push({ row: r.row, value: r.raw });
    const prev = best.get(commit.hash);
    if (!prev || RANK[r.decision] > RANK[prev.decision]) best.set(commit.hash, { commit, decision: r.decision });
  }
  for (const { commit, decision } of best.values()) {
    if (decision === "yes") summary.yes.push(commit);
    else if (decision === "no") summary.no.push(commit);
    else if (decision === "empty") summary.empty++;
  }
  return summary;
}

/** The yes commits to check, leaving the user's own selection untouched. */
export function toCheck<C extends { hash: string }>(summary: ChoiceSummary<C>, selected: Set<string>): C[] {
  return summary.yes.filter((c) => !selected.has(c.hash));
}

export interface Vote {
  file: string;
  decision: "yes" | "no";
}

/** Full hash -> what each imported file said about it. */
export type ChoiceVotes = Map<string, Vote[]>;

/** Adds a file's answers; importing the same file name again replaces its earlier answers. */
export function addVotes(votes: ChoiceVotes, summary: ChoiceSummary): ChoiceVotes {
  const next: ChoiceVotes = new Map();
  for (const [hash, list] of votes) {
    const kept = list.filter((v) => v.file !== summary.file);
    if (kept.length > 0) next.set(hash, kept);
  }
  const add = (hash: string, decision: Vote["decision"]) => next.set(hash, [...(next.get(hash) ?? []), { file: summary.file, decision }]);
  summary.yes.forEach((c) => add(c.hash, "yes"));
  summary.no.forEach((c) => add(c.hash, "no"));
  return next;
}

export interface ChoiceBadge {
  /** Files that said yes. */
  chosenBy: string[];
  /** Another file said no. */
  disagreement: boolean;
}

/** The "chosen by" badge of a commit; null when no file said yes. */
export function badgeOf(votes: Vote[] | undefined): ChoiceBadge | null {
  const chosenBy = (votes ?? []).filter((v) => v.decision === "yes").map((v) => v.file);
  if (chosenBy.length === 0) return null;
  return { chosenBy, disagreement: (votes ?? []).some((v) => v.decision === "no") };
}

/** "Ana.xlsx: Si, Luis.xlsx: No". */
export function votesTitle(votes: Vote[], yes: string, no: string): string {
  return votes.map((v) => `${v.file}: ${v.decision === "yes" ? yes : no}`).join(", ");
}

/** Chosen (yes) commits still selected that the current list does not show. */
export function notInList(votes: ChoiceVotes, selected: Set<string>, visible: Set<string>): string[] {
  return [...votes].filter(([hash, list]) => selected.has(hash) && !visible.has(hash) && list.some((v) => v.decision === "yes")).map(([hash]) => hash);
}

/** Selected commits in the order of the list, then the ones outside it in selection order. */
export function inListOrder<C extends { hash: string }>(selected: C[], visible: C[]): C[] {
  const chosen = new Set(selected.map((c) => c.hash));
  const shown = visible.filter((c) => chosen.has(c.hash));
  const shownSet = new Set(shown.map((c) => c.hash));
  return [...shown, ...selected.filter((c) => !shownSet.has(c.hash))];
}

import type { Hunk, Range, SplitRow } from "./diffModel.ts";

/** A line of the current worktree file, with its 1-based line number. */
export interface ConflictLine {
  line: number;
  text: string;
}

/**
 * Side-by-side rows of a file with conflict markers. Lines outside conflicts appear
 * once on both sides; inside a block the target lines (before `=======`) go left and
 * the incoming commit lines go right, padded with `null`. A diff3 base section
 * (`|||||||`) is left out.
 */
export type ConflictRow =
  | { kind: "same"; line: number; text: string }
  | { kind: "conflict"; block: number; left: ConflictLine | null; right: ConflictLine | null };

export interface ConflictBlock {
  index: number;
  /** Line of the block's `<<<<<<<` marker, where the editor is opened. */
  markerLine: number;
}

export function conflictRows(content: string): { rows: ConflictRow[]; blocks: ConflictBlock[] } {
  const lines = content.split("\n").map((l) => l.replace(/\r$/, ""));
  if (lines.length > 0 && lines[lines.length - 1] === "" && content.endsWith("\n")) lines.pop();
  const rows: ConflictRow[] = [];
  const blocks: ConflictBlock[] = [];
  let section: "none" | "target" | "base" | "incoming" = "none";
  let left: ConflictLine[] = [];
  let right: ConflictLine[] = [];

  const flush = () => {
    const block = blocks.length - 1;
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      rows.push({ kind: "conflict", block, left: left[i] ?? null, right: right[i] ?? null });
    }
    left = [];
    right = [];
  };

  lines.forEach((text, i) => {
    const line = i + 1;
    if (section === "none" && text.startsWith("<<<<<<<")) {
      blocks.push({ index: blocks.length, markerLine: line });
      section = "target";
    } else if (section === "target" && text.startsWith("|||||||")) {
      section = "base";
    } else if ((section === "target" || section === "base") && text.startsWith("=======")) {
      section = "incoming";
    } else if (section === "incoming" && text.startsWith(">>>>>>>")) {
      flush();
      section = "none";
    } else if (section === "target") {
      left.push({ line, text });
    } else if (section === "incoming") {
      right.push({ line, text });
    } else if (section === "none") {
      rows.push({ kind: "same", line, text });
    }
  });
  if (section !== "none") flush();
  return { rows, blocks };
}

/**
 * The lines of each side of the conflict view in order: common lines plus the target
 * lines (left) or the incoming lines (right). Each side reads as a whole file, so it can
 * be highlighted on its own.
 */
export function conflictSides(rows: ConflictRow[]): { left: ConflictLine[]; right: ConflictLine[] } {
  const left: ConflictLine[] = [];
  const right: ConflictLine[] = [];
  for (const r of rows) {
    if (r.kind === "same") {
      left.push({ line: r.line, text: r.text });
      right.push({ line: r.line, text: r.text });
    } else {
      if (r.left) left.push(r.left);
      if (r.right) right.push(r.right);
    }
  }
  return { left, right };
}

/**
 * A searchable piece of text shown in the viewer. `row` locates it for scrolling; `keys`
 * name the cells that show it (a line shown on both sides is one cell with two keys,
 * so it counts once).
 */
export interface SearchCell {
  row: string;
  keys: string[];
  text: string;
}

export interface Hit {
  row: string;
  keys: string[];
  start: number;
  end: number;
}

/** Case-insensitive, non-overlapping matches of `query`, in display order. */
export function findHits(cells: SearchCell[], query: string): Hit[] {
  const q = query.toLowerCase();
  if (!q) return [];
  const hits: Hit[] = [];
  for (const { row, keys, text } of cells) {
    const t = text.toLowerCase();
    for (let at = t.indexOf(q); at !== -1; at = t.indexOf(q, at + q.length)) hits.push({ row, keys, start: at, end: at + q.length });
  }
  return hits;
}

/** Character ranges of the hits in each cell key. */
export function rangesByCell(hits: Hit[]): Map<string, Range[]> {
  const map = new Map<string, Range[]>();
  for (const h of hits) {
    for (const key of h.keys) map.set(key, [...(map.get(key) ?? []), [h.start, h.end]]);
  }
  return map;
}

/** Searchable cells of the conflict view: row index, `|L` target and `|R` incoming. */
export function conflictCells(rows: ConflictRow[]): SearchCell[] {
  const cells: SearchCell[] = [];
  rows.forEach((r, i) => {
    const row = String(i);
    if (r.kind === "same") cells.push({ row, keys: [`${row}|L`, `${row}|R`], text: r.text });
    else {
      if (r.left) cells.push({ row, keys: [`${row}|L`], text: r.left.text });
      if (r.right) cells.push({ row, keys: [`${row}|R`], text: r.right.text });
    }
  });
  return cells;
}

/** Searchable cells of the side-by-side compare, keyed by split row id and side. */
export function compareCells(split: SplitRow[]): SearchCell[] {
  const cells: SearchCell[] = [];
  for (const r of split) {
    if (r.type !== "pair") continue;
    if (r.left && r.left === r.right) cells.push({ row: r.id, keys: [`${r.id}|L`, `${r.id}|R`], text: r.left.text });
    else {
      if (r.left) cells.push({ row: r.id, keys: [`${r.id}|L`], text: r.left.text });
      if (r.right) cells.push({ row: r.id, keys: [`${r.id}|R`], text: r.right.text });
    }
  }
  return cells;
}

/** Lines only in the target (removed) and only in the commit (added). */
export function compareSummary(hunks: Hunk[]): { onlyTarget: number; onlyCommit: number } {
  let onlyTarget = 0;
  let onlyCommit = 0;
  for (const h of hunks) {
    for (const l of h.lines) {
      if (l.kind === "del") onlyTarget++;
      else if (l.kind === "add") onlyCommit++;
    }
  }
  return { onlyTarget, onlyCommit };
}

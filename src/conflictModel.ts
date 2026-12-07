import { changeStops, type Hunk, type MarkedSegment, type Range, type Segment, type SplitRow } from "./diffModel.ts";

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

/**
 * Character ranges of the first `limit` hits in each cell key, in one pass. Cells that
 * share a hit (a line shown on both sides) share the range object, not the array.
 */
export function rangesByCell(hits: Hit[], limit = Infinity): Map<string, Range[]> {
  const map = new Map<string, Range[]>();
  const n = Math.min(hits.length, limit);
  for (let i = 0; i < n; i++) {
    const h = hits[i];
    const range: Range = [h.start, h.end];
    for (const key of h.keys) {
      const list = map.get(key);
      if (list) list.push(range);
      else map.set(key, [range]);
    }
  }
  return map;
}

/** Rows that hold hits, in display order, each once. */
export function hitRows(hits: Hit[]): string[] {
  const rows: string[] = [];
  for (const h of hits) if (rows[rows.length - 1] !== h.row) rows.push(h.row);
  return rows;
}

/**
 * Same result as `markRanges` for ranges sorted by start and not overlapping (search
 * hits), in a single pass over segments and ranges instead of ranges × pieces.
 */
export function markSorted(segments: Segment[], ranges: Range[]): MarkedSegment[] {
  const out: MarkedSegment[] = [];
  const add = (text: string, cls: string, changed: boolean) => {
    const last = out[out.length - 1];
    if (last && last.cls === cls && last.changed === changed) last.text += text;
    else out.push({ text, cls, changed });
  };
  let r = 0;
  let pos = 0;
  for (const seg of segments) {
    const end = pos + seg.text.length;
    let at = pos;
    while (at < end) {
      while (r < ranges.length && ranges[r][1] <= at) r++;
      const range = ranges[r];
      if (!range || range[0] >= end) {
        add(seg.text.slice(at - pos), seg.cls, false);
        at = end;
      } else if (range[0] > at) {
        add(seg.text.slice(at - pos, range[0] - pos), seg.cls, false);
        at = range[0];
      } else {
        const stop = Math.min(range[1], end);
        add(seg.text.slice(at - pos, stop - pos), seg.cls, true);
        at = stop;
      }
    }
    pos = end;
  }
  return out;
}

/** What a mark of the overview ruler stands for. */
export type RulerKind = "onlyTarget" | "onlyCommit" | "changed" | "conflict";

/**
 * Consecutive rows of one kind, located by the row ids the view renders (`firstRow` to
 * `lastRow`) and described by file lines `from`-`to`: target lines for `onlyTarget`,
 * commit lines for `onlyCommit` and `changed`, worktree lines for `conflict`.
 */
export interface RulerRun {
  kind: RulerKind;
  firstRow: string;
  lastRow: string;
  from: number;
  to: number;
}

/**
 * Ruler runs of the side-by-side compare: a deleted line alone is only in the target, an
 * added line alone only in the commit, a deleted line paired with an added one changed.
 * Unchanged rows, hidden gaps and separators end a run.
 */
export function compareRuns(split: SplitRow[]): RulerRun[] {
  const runs: RulerRun[] = [];
  let open: RulerRun | null = null;
  for (const r of split) {
    if (r.type !== "pair" || r.left === r.right) {
      open = null;
      continue;
    }
    const kind: RulerKind = r.left && r.right ? "changed" : r.left ? "onlyTarget" : "onlyCommit";
    const line = (kind === "onlyTarget" ? r.left?.oldNo : r.right?.newNo) ?? 0;
    if (open && open.kind === kind) {
      open.lastRow = r.id;
      open.to = line;
    } else {
      open = { kind, firstRow: r.id, lastRow: r.id, from: line, to: line };
      runs.push(open);
    }
  }
  return runs;
}

/** Row ids where each block of consecutive changes of the compare starts, in order. */
export function compareStops(hunks: Hunk[]): string[] {
  return changeStops([{ path: "", hunks }]).map((s) => s.rowId);
}

/** One ruler run per conflict block over the rows of the conflict view (row index ids). */
export function conflictRuns(rows: ConflictRow[]): RulerRun[] {
  const runs: RulerRun[] = [];
  let open: RulerRun | null = null;
  let block = -1;
  rows.forEach((r, i) => {
    if (r.kind !== "conflict") {
      open = null;
      return;
    }
    const lines = [r.left?.line, r.right?.line].filter((n): n is number => n != null);
    if (!open || r.block !== block) {
      open = { kind: "conflict", firstRow: String(i), lastRow: String(i), from: Math.min(...lines), to: Math.max(...lines) };
      block = r.block;
      runs.push(open);
    } else {
      open.lastRow = String(i);
      open.from = Math.min(open.from, ...lines);
      open.to = Math.max(open.to, ...lines);
    }
  });
  return runs;
}

/** Ruler runs of the current file: each block from its `<<<<<<<` line to its `>>>>>>>` line. */
export function currentFileRuns(content: string): RulerRun[] {
  const lines = content.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const runs: RulerRun[] = [];
  let start = 0;
  lines.forEach((text, i) => {
    const line = i + 1;
    if (!start && text.startsWith("<<<<<<<")) start = line;
    else if (start && text.startsWith(">>>>>>>")) {
      runs.push({ kind: "conflict", firstRow: String(start), lastRow: String(line), from: start, to: line });
      start = 0;
    }
  });
  if (start) runs.push({ kind: "conflict", firstRow: String(start), lastRow: String(lines.length), from: start, to: lines.length });
  return runs;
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

import type { CodeMatch, CodeSearchResult } from "./api.ts";

/** Offsets in this module are UTF-16 code units (JavaScript string indices), as the backend sends them. */
export type Range = [number, number];

export interface FileGroup {
  path: string;
  matches: CodeMatch[];
}

export type Row = { kind: "file"; path: string; count: number } | { kind: "match"; path: string; match: CodeMatch };

/** Matches grouped by file, files in the order they first appear. */
export function groupByFile(matches: CodeMatch[]): FileGroup[] {
  const byPath = new Map<string, FileGroup>();
  for (const match of matches) {
    let group = byPath.get(match.path);
    if (!group) {
      group = { path: match.path, matches: [] };
      byPath.set(match.path, group);
    }
    group.matches.push(match);
  }
  return [...byPath.values()];
}

/** The visible rows, in order: each file header, then its matches unless the file is collapsed. */
export function flattenRows(groups: FileGroup[], collapsed: Set<string>): Row[] {
  const rows: Row[] = [];
  for (const group of groups) {
    rows.push({ kind: "file", path: group.path, count: group.matches.length });
    if (!collapsed.has(group.path)) for (const match of group.matches) rows.push({ kind: "match", path: group.path, match });
  }
  return rows;
}

/** Moves the keyboard cursor by `delta`, staying within `[0, length)`; -1 when there are no rows. */
export function moveCursor(current: number, delta: number, length: number): number {
  if (length === 0) return -1;
  const from = Math.min(current, length - 1);
  if (from < 0) return 0;
  return Math.max(0, Math.min(length - 1, from + delta));
}

export interface Summary {
  key: "codeSearch.noResults" | "codeSearch.summary1" | "codeSearch.summaryFiles1" | "codeSearch.summary";
  results: number;
  files: number;
  truncated: boolean;
}

/** What the summary line says: the i18n key for the counts and whether the result was cut. */
export function summaryOf(result: CodeSearchResult): Summary {
  const results = result.matches.length;
  const files = result.totalFiles;
  const key = results === 0 ? "codeSearch.noResults" : results === 1 ? "codeSearch.summary1" : files === 1 ? "codeSearch.summaryFiles1" : "codeSearch.summary";
  return { key, results, files, truncated: result.truncated };
}

/** The match ranges (relative to the whole line) moved into the shown text, clipped to it. */
export function textRanges(match: CodeMatch): Range[] {
  const length = match.text.length;
  const out: Range[] = [];
  for (const [a, b] of match.ranges) {
    const start = Math.max(0, a - match.textOffset);
    const end = Math.min(length, b - match.textOffset);
    if (start < end) out.push([start, end]);
  }
  return out;
}

/** Splits `text` into plain and highlighted pieces; empty or out-of-bounds ranges are ignored. */
export function splitHighlights(text: string, ranges: Range[]): { text: string; hit: boolean }[] {
  const out: { text: string; hit: boolean }[] = [];
  let pos = 0;
  const sorted = ranges.filter(([a, b]) => a < b && a < text.length).sort((x, y) => x[0] - y[0]);
  for (const [a, b] of sorted) {
    const start = Math.max(a, pos);
    const end = Math.min(b, text.length);
    if (start >= end) continue;
    if (start > pos) out.push({ text: text.slice(pos, start), hit: false });
    out.push({ text: text.slice(start, end), hit: true });
    pos = end;
  }
  if (pos < text.length || out.length === 0) out.push({ text: text.slice(pos), hit: false });
  return out;
}

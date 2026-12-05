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

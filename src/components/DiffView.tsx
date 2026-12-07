import { memo, useMemo } from "react";
import { ChevronsDownUp, ChevronDown, ChevronUp } from "lucide-react";
import { markSorted } from "../conflictModel";
import { DiffLine, markRanges, MarkedSegment, Range, Row, Segment, toSplit, wordDiff } from "../diffModel";
import { useI18n } from "../i18n";

export type DiffMode = "split" | "unified";

/** Lines revealed per click on a context gap. */
export const EXPAND_STEP = 20;

interface Props {
  rows: Row[];
  mode: DiffMode;
  oldSegs: Segment[][] | null;
  newSegs: Segment[][] | null;
  /** Row id of the change the toolbar navigation points at. */
  currentRow: string | null;
  onReveal: (key: string, side: "top" | "bottom", count: number) => void;
  /** Search matches per cell (`<row id>|L` or `|R`, split mode only) and the current one. */
  search?: SearchMarks;
}

export interface SearchMarks {
  /** Highlighted matches per cell key; the same array while the query does not change. */
  ranges: Map<string, Range[]>;
  /** Cell keys and range of the current match; `range` keeps its identity while the match is current. */
  current: { keys: string[]; range: Range } | null;
}

/** Matches of one cell: a stable array, or undefined when the cell has none. */
export function cellHits(search: SearchMarks | undefined, key: string): Range[] | undefined {
  return search?.ranges.get(key);
}

/** Range of the current match when it is in this cell. */
export function cellCurrent(search: SearchMarks | undefined, key: string): Range | undefined {
  const c = search?.current;
  return c && c.keys.includes(key) ? c.range : undefined;
}

/** Word-level ranges for each deleted/added line paired with a counterpart. */
function wordRanges(rows: Row[]): Map<DiffLine, Range[]> {
  const ranges = new Map<DiffLine, Range[]>();
  let i = 0;
  while (i < rows.length) {
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < rows.length) {
      const r = rows[i];
      if (r.type === "line" && r.line.kind === "del" && adds.length === 0) dels.push(r.line);
      else if (r.type === "line" && r.line.kind === "add") adds.push(r.line);
      else break;
      i++;
    }
    if (dels.length === 0 && adds.length === 0) {
      i++;
      continue;
    }
    for (let k = 0; k < Math.min(dels.length, adds.length); k++) {
      const { left, right } = wordDiff(dels[k].text, adds[k].text);
      // A line that changed completely reads better without a second tint on top.
      if (left.length > 0 && !(left.length === 1 && left[0][1] - left[0][0] === dels[k].text.length)) ranges.set(dels[k], left);
      if (right.length > 0 && !(right.length === 1 && right[0][1] - right[0][0] === adds[k].text.length)) ranges.set(adds[k], right);
    }
  }
  return ranges;
}

const withClass = (segs: Segment[], ranges: Range[] | undefined, cls: string, mark: (s: Segment[], r: Range[]) => MarkedSegment[] = markRanges): Segment[] =>
  ranges && ranges.length > 0 ? mark(segs, ranges).map((p) => ({ text: p.text, cls: p.changed ? `${p.cls} ${cls}`.trim() : p.cls })) : segs;

/**
 * A highlighted line of code with word changes, search matches and the current match.
 * Highlighting comes from the file; if it does not match the text, the text is shown plain.
 * Search matches are sorted and do not overlap, so they are marked in one pass.
 * Memoized: a line re-renders only when its own text, highlighting or marks change.
 */
export const CodeText = memo(function CodeText({ text, segs, word, hits, current }: { text: string; segs: Segment[] | undefined; word?: Range[]; hits?: Range[]; current?: Range }) {
  const base = segs && segs.map((s) => s.text).join("") === text ? segs : [{ text, cls: "" }];
  const parts = withClass(withClass(withClass(base, word, "word"), hits, "find-hit", markSorted), current ? [current] : undefined, "current-hit", markSorted);
  return (
    <span className="code">
      {parts.map((p, i) =>
        /\bfind-hit\b/.test(p.cls) ? (
          <mark key={i} className={p.cls}>
            {p.text}
          </mark>
        ) : (
          <span key={i} className={p.cls || undefined}>
            {p.text}
          </span>
        ),
      )}
      {text === "" && " "}
    </span>
  );
});

function Code({ line, segs, ranges, hits, current }: { line: DiffLine; segs: Segment[] | undefined; ranges: Range[] | undefined; hits?: Range[]; current?: Range }) {
  return <CodeText text={line.text} segs={segs} word={ranges} hits={hits} current={current} />;
}

interface SideProps {
  line: DiffLine | null;
  which: "left" | "right";
  segs: Segment[] | undefined;
  word: Range[] | undefined;
  hits: Range[] | undefined;
  current: Range | undefined;
}

function Side({ line, which, segs, word, hits, current }: SideProps) {
  return line ? (
    <>
      <Num n={which === "left" ? line.oldNo : line.newNo} />
      <span className={`cell ${line.kind === "ctx" ? "" : line.kind}`}>
        <Code line={line} segs={segs} ranges={word} hits={hits} current={current} />
      </span>
    </>
  ) : (
    <>
      <span className="num empty" />
      <span className="cell empty" />
    </>
  );
}

/**
 * One side-by-side row. Every prop keeps its identity between renders unless this row
 * changed, so a new search query or current match re-renders only the rows it touches.
 */
const SplitLine = memo(function SplitLine(p: {
  id: string;
  isCurrent: boolean;
  expanded: boolean | undefined;
  left: DiffLine | null;
  right: DiffLine | null;
  leftSegs: Segment[] | undefined;
  rightSegs: Segment[] | undefined;
  leftWord: Range[] | undefined;
  rightWord: Range[] | undefined;
  leftHits: Range[] | undefined;
  rightHits: Range[] | undefined;
  leftCurrent: Range | undefined;
  rightCurrent: Range | undefined;
}) {
  return (
    <div data-row={p.id} className={`d-row${p.isCurrent ? " current" : ""}${p.expanded ? " expanded" : ""}`} role="row">
      <Side line={p.left} which="left" segs={p.leftSegs} word={p.leftWord} hits={p.leftHits} current={p.leftCurrent} />
      <Side line={p.right} which="right" segs={p.rightSegs} word={p.rightWord} hits={p.rightHits} current={p.rightCurrent} />
    </div>
  );
});

function Gap({ row, onReveal }: { row: Extract<Row, { type: "gap" }>; onReveal: Props["onReveal"] }) {
  const { t } = useI18n();
  const count = row.newTo - row.newFrom + 1;
  return (
    <div className="d-gap" role="row">
      <span className="gap-actions">
        {!row.atEnd && (
          <button type="button" className="btn ghost" onClick={() => onReveal(row.key, "bottom", EXPAND_STEP)} title={t("viewer.expandUp", { count: EXPAND_STEP })} aria-label={t("viewer.expandUp", { count: EXPAND_STEP })}>
            <ChevronUp size={14} />
          </button>
        )}
        {!row.atStart && (
          <button type="button" className="btn ghost" onClick={() => onReveal(row.key, "top", EXPAND_STEP)} title={t("viewer.expandDown", { count: EXPAND_STEP })} aria-label={t("viewer.expandDown", { count: EXPAND_STEP })}>
            <ChevronDown size={14} />
          </button>
        )}
        <button type="button" className="btn ghost" onClick={() => onReveal(row.key, row.atEnd ? "top" : "bottom", count)} title={t("viewer.expandAll", { count })} aria-label={t("viewer.expandAll", { count })}>
          <ChevronsDownUp size={14} />
        </button>
      </span>
      <span className="gap-text">
        {t("viewer.hidden", { count })}
        {row.section && <span className="mono section"> {row.section}</span>}
      </span>
    </div>
  );
}

function Num({ n }: { n: number | null }) {
  return <span className="num mono">{n ?? ""}</span>;
}

/** The diff of one file, unified or side by side, with expandable context. */
export const DiffView = memo(function DiffView({ rows, mode, oldSegs, newSegs, currentRow, onReveal, search }: Props) {
  const ranges = useMemo(() => wordRanges(rows), [rows]);
  const split = useMemo(() => (mode === "split" ? toSplit(rows) : null), [rows, mode]);
  const segsOf = (line: DiffLine) => (line.kind === "del" ? oldSegs?.[(line.oldNo ?? 0) - 1] : newSegs?.[(line.newNo ?? 0) - 1]);

  if (split) {
    return (
      <div className="diff-table split" role="table">
        {split.map((r) => {
          if (r.type === "gap") return <Gap key={`gap${r.key}`} row={r} onReveal={onReveal} />;
          if (r.type === "sep") return <div key={`sep${r.key}`} className="d-gap sep" role="row"><span className="gap-text mono">{r.section || "⋯"}</span></div>;
          const lk = search ? `${r.id}|L` : "";
          const rk = search ? `${r.id}|R` : "";
          return (
            <SplitLine
              key={r.id}
              id={r.id}
              isCurrent={r.id === currentRow}
              expanded={r.expanded}
              left={r.left}
              right={r.right}
              leftSegs={r.left ? segsOf(r.left) : undefined}
              rightSegs={r.right ? segsOf(r.right) : undefined}
              leftWord={r.left ? ranges.get(r.left) : undefined}
              rightWord={r.right ? ranges.get(r.right) : undefined}
              leftHits={cellHits(search, lk)}
              rightHits={cellHits(search, rk)}
              leftCurrent={cellCurrent(search, lk)}
              rightCurrent={cellCurrent(search, rk)}
            />
          );
        })}
      </div>
    );
  }

  return (
    <div className="diff-table unified" role="table">
      {rows.map((r) => {
        if (r.type === "gap") return <Gap key={`gap${r.key}`} row={r} onReveal={onReveal} />;
        if (r.type === "sep") return <div key={`sep${r.key}`} className="d-gap sep" role="row"><span className="gap-text mono">{r.section || "⋯"}</span></div>;
        const { line } = r;
        return (
          <div key={r.id} data-row={r.id} className={`d-row ${line.kind === "ctx" ? "" : line.kind}${r.id === currentRow ? " current" : ""}${r.expanded ? " expanded" : ""}`} role="row">
            <Num n={line.oldNo} />
            <Num n={line.newNo} />
            <span className="sign mono" aria-hidden="true">
              {line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}
            </span>
            <span className="cell">
              <Code line={line} segs={segsOf(line)} ranges={ranges.get(line)} />
            </span>
          </div>
        );
      })}
    </div>
  );
});

/** The whole file as it is in the commit, highlighted, with the added lines marked. */
export function FullFile({ segs, added }: { segs: Segment[][]; added: Set<number> }) {
  return (
    <div className="diff-table full" role="table">
      {segs.map((line, i) => (
        <div key={i} className={`d-row${added.has(i + 1) ? " add" : ""}`} role="row">
          <Num n={i + 1} />
          <span className="cell">
            <span className="code">
              {line.map((s, k) => (
                <span key={k} className={s.cls || undefined}>
                  {s.text}
                </span>
              ))}
              {line.length === 0 && " "}
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}

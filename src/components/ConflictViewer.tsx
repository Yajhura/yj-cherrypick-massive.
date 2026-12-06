import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Code, LoaderCircle, Maximize2, Minimize2, RefreshCw, Search, WrapText, X } from "lucide-react";
import { api, ConflictFile, errorMessage } from "../api";
import { compareCells, compareSummary, conflictCells, conflictRows, conflictSides, ConflictLine, findHits, rangesByCell, SearchCell } from "../conflictModel";
import { buildRows, languageFor, parseHunks, Reveal, Row, Segment, toSplit } from "../diffModel";
import { highlightLines } from "../highlight";
import { useI18n } from "../i18n";
import { cellMarks, CodeText, DiffView, SearchMarks } from "./DiffView";

type View = "conflicts" | "compare" | "current";

const MAX_PREF = "cpm.conflictMaximized";

function readMaximized(): boolean {
  try {
    return window.localStorage.getItem(MAX_PREF) === "1";
  } catch {
    return false;
  }
}

function writeMaximized(on: boolean) {
  try {
    window.localStorage.setItem(MAX_PREF, on ? "1" : "0");
  } catch {
    // The preference is a convenience.
  }
}

interface Props {
  /** Conflicted file to show; `null` keeps the viewer closed. */
  path: string | null;
  onClose: () => void;
  onOpenInEditor: (path: string) => void;
  /** Re-merges the file in the target's line endings; resolves to the refreshed file. */
  onResolveLineEndings: (path: string) => Promise<ConflictFile | null>;
  /** False once the file was resolved in this pick, so manual edits are not replaced. */
  canResolveEol: boolean;
  resolving: boolean;
  /** Outcome of the last line-ending resolution of this file. */
  note: { text: string; error?: boolean } | null;
}

/** Highlighted segments keyed by the line number of each side line. */
function segsByLine(lines: ConflictLine[], language: string | null): Map<number, Segment[]> {
  const segs = highlightLines(lines.map((l) => l.text).join("\n"), language);
  return new Map(lines.map((l, i) => [l.line, segs[i] ?? []]));
}

/**
 * A conflicted file of the paused session: the conflict blocks side by side, the whole
 * target vs the whole commit, or the current worktree file. Highlighted, searchable and
 * optionally full screen.
 */
export function ConflictViewer({ path, onClose, onOpenInEditor, onResolveLineEndings, canResolveEol, resolving, note }: Props) {
  const { t, te } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<ConflictFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<View>("conflicts");
  const [block, setBlock] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [patch, setPatch] = useState<string | null>(null);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [reveal, setReveal] = useState<Map<string, Reveal>>(new Map());
  const [query, setQuery] = useState("");
  const [hit, setHit] = useState(0);
  const [maximized, setMaximizedState] = useState(readMaximized);
  const setMaximized = (on: boolean) => {
    setMaximizedState(on);
    writeMaximized(on);
  };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (path && !el.open) el.showModal();
    if (!path && el.open) el.close();
  }, [path]);

  useEffect(() => {
    if (!path) return;
    let stale = false;
    setLoading(true);
    setError(null);
    api
      .conflictFile(path)
      .then((f) => !stale && setFile(f))
      .catch((e) => !stale && setError(te(errorMessage(e))))
      .finally(() => !stale && setLoading(false));
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, reloadKey]);

  useEffect(() => {
    if (!path) {
      setFile(null);
      setView("conflicts");
      setBlock(0);
      setQuery("");
      setHit(0);
    }
    setPatch(null);
    setCompareError(null);
    setReveal(new Map());
  }, [path, reloadKey]);

  const textual = file != null && !file.binary && !file.tooLarge;

  // The compare patch is read once per file and reload, the first time it is shown.
  useEffect(() => {
    if (!path || view !== "compare" || !textual || patch !== null) return;
    let stale = false;
    setCompareError(null);
    api
      .conflictCompare(path)
      .then((p) => !stale && setPatch(p))
      .catch((e) => !stale && setCompareError(te(errorMessage(e))));
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, view, textual, patch]);

  const language = path ? languageFor(path) : null;
  const parsed = useMemo(() => (file?.working != null ? conflictRows(file.working) : null), [file]);
  const blocks = parsed?.blocks ?? [];

  // Highlighting: each side of the conflict view is highlighted as a file of its own.
  const sideSegs = useMemo(() => {
    if (!parsed || view !== "conflicts") return null;
    const { left, right } = conflictSides(parsed.rows);
    return { left: segsByLine(left, language), right: segsByLine(right, language) };
  }, [parsed, view, language]);
  const currentSegs = useMemo(() => (file?.working != null && view === "current" ? highlightLines(file.working, language) : null), [file, view, language]);
  const currentLines = useMemo(() => (currentSegs ? currentSegs.map((l) => l.map((s) => s.text).join("")) : []), [currentSegs]);
  const oldSegs = useMemo(() => (textual && view === "compare" ? highlightLines(file.target ?? "", language) : null), [file, textual, view, language]);
  const newSegs = useMemo(() => (textual && view === "compare" ? highlightLines(file.incoming ?? "", language) : null), [file, textual, view, language]);

  const hunks = useMemo(() => (patch !== null ? parseHunks(patch) : null), [patch]);
  const compareRows = useMemo((): Row[] => {
    if (!hunks || !newSegs) return [];
    const lines = newSegs.map((l) => l.map((s) => s.text).join(""));
    if (hunks.length > 0) return buildRows(hunks, lines, reveal);
    // No differences: both sides are the same file.
    return lines.map((text, i): Row => ({ type: "line", id: `0:${i}`, line: { kind: "ctx", text, oldNo: i + 1, newNo: i + 1 } }));
  }, [hunks, newSegs, reveal]);
  const summary = useMemo(() => (hunks ? compareSummary(hunks) : null), [hunks]);

  const onReveal = useCallback((key: string, side: "top" | "bottom", count: number) => {
    setReveal((all) => {
      const next = new Map(all);
      const r = next.get(key) ?? { top: 0, bottom: 0 };
      next.set(key, { ...r, [side]: r[side] + count });
      return next;
    });
  }, []);

  // Lines inside a block, marker lines included, for the current-file view.
  const conflictLines = useMemo(() => {
    const set = new Set<number>();
    for (const r of parsed?.rows ?? []) {
      if (r.kind !== "conflict") continue;
      if (r.left) set.add(r.left.line);
      if (r.right) set.add(r.right.line);
    }
    const lines = (file?.working ?? "").split("\n");
    lines.forEach((l, i) => /^(<<<<<<<|=======|>>>>>>>|\|\|\|\|\|\|\|)/.test(l) && set.add(i + 1));
    return set;
  }, [parsed, file]);

  // Search runs over the cells of the current view.
  const cells = useMemo((): SearchCell[] => {
    if (!textual) return [];
    if (view === "conflicts") return parsed ? conflictCells(parsed.rows) : [];
    if (view === "compare") return compareCells(toSplit(compareRows));
    return currentLines.map((text, i) => ({ row: String(i + 1), keys: [String(i + 1)], text }));
  }, [textual, view, parsed, compareRows, currentLines]);
  const hits = useMemo(() => findHits(cells, query), [cells, query]);
  const current = hits.length > 0 ? Math.min(hit, hits.length - 1) : -1;
  const search = useMemo((): SearchMarks => ({ ranges: rangesByCell(hits), current: hits[current] ?? null }), [hits, current]);

  useEffect(() => {
    const h = hits[current];
    if (!h) return;
    const attr = view === "conflicts" ? "data-srow" : view === "compare" ? "data-row" : "data-line";
    bodyRef.current?.querySelector(`[${attr}="${h.row}"]`)?.scrollIntoView({ block: "center" });
  }, [hits, current, view]);

  const step = (delta: number) => hits.length > 0 && setHit((current + delta + hits.length) % hits.length);

  const goTo = (index: number) => {
    setBlock(index);
    const attr = view === "conflicts" ? `[data-block="${index}"]` : `[data-line="${blocks[index]?.markerLine}"]`;
    bodyRef.current?.querySelector(attr)?.scrollIntoView({ block: "center" });
  };

  const cell = (line: ConflictLine | null, kind: string, key: string, segs: Map<number, Segment[]> | undefined) =>
    line ? (
      <>
        <span className="num">{line.line}</span>
        <span className={`cell ${kind}`}>
          <CodeText text={line.text} segs={segs?.get(line.line)} {...cellMarks(search, key)} />
        </span>
      </>
    ) : (
      <>
        <span className="num empty" />
        <span className="cell empty" />
      </>
    );

  let body: React.ReactNode = null;
  if (file && !textual) {
    body = <p className="viewer-note">{file.binary ? t("conflict.binary") : t("conflict.tooLarge")}</p>;
  } else if (file && view === "conflicts") {
    body = !parsed ? (
      <p className="viewer-note">{t("conflict.missing")}</p>
    ) : (
      <>
        {blocks.length === 0 && <p className="viewer-note">{t("conflict.noMarkers")}</p>}
        <div className="diff-table split" role="table">
          {parsed.rows.map((r, i) => {
            if (r.kind === "same") {
              return (
                <div key={i} data-srow={i} className="d-row" role="row">
                  {cell(r, "", `${i}|L`, sideSegs?.left)}
                  {cell(r, "", `${i}|R`, sideSegs?.right)}
                </div>
              );
            }
            const first = i === 0 || parsed.rows[i - 1].kind !== "conflict" || (parsed.rows[i - 1] as { block: number }).block !== r.block;
            return (
              <div key={i} data-srow={i} data-block={first ? r.block : undefined} className={`d-row conflict-row${first ? " block-start" : ""}${r.block === block ? " current" : ""}`} role="row">
                {cell(r.left, "del", `${i}|L`, sideSegs?.left)}
                {cell(r.right, "add", `${i}|R`, sideSegs?.right)}
              </div>
            );
          })}
        </div>
      </>
    );
  } else if (file && view === "current") {
    body =
      file.working == null ? (
        <p className="viewer-note">{t("conflict.missing")}</p>
      ) : (
        <div className="diff-table full" role="table">
          {currentLines.map((text, i) => (
            <div key={i} data-line={i + 1} className={`d-row${conflictLines.has(i + 1) ? " conflict-line" : ""}`} role="row">
              <span className="num">{i + 1}</span>
              <span className="cell">
                <CodeText text={text} segs={currentSegs?.[i]} {...cellMarks(search, String(i + 1))} />
              </span>
            </div>
          ))}
        </div>
      );
  } else if (file && view === "compare") {
    if (compareError) body = null;
    else if (patch === null) body = <p className="viewer-note"><LoaderCircle size={14} className="spin" /></p>;
    else {
      const same = hunks?.length === 0;
      body = (
        <>
          {same && <p className="viewer-note">{file.target !== file.incoming ? t("conflict.eolOnlyDiff") : t("conflict.noDiff")}</p>}
          <DiffView rows={compareRows} mode="split" oldSegs={oldSegs} newSegs={newSegs} currentRow={null} onReveal={onReveal} search={search} />
        </>
      );
    }
  }

  const views: { id: View; label: string }[] = [
    { id: "conflicts", label: t("conflict.viewConflicts") },
    { id: "compare", label: t("conflict.viewCompare") },
    { id: "current", label: t("conflict.viewCurrent") },
  ];

  return (
    <dialog
      ref={ref}
      className={`conflict-dialog${maximized ? " maximized" : ""}`}
      aria-labelledby="conflict-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key.toLowerCase() === "f" && e.ctrlKey && !e.altKey) {
          e.preventDefault();
          e.stopPropagation();
          searchRef.current?.focus();
          searchRef.current?.select();
        } else if (e.key === "F3") {
          e.preventDefault();
          step(e.shiftKey ? -1 : 1);
        }
      }}
    >
      {path && (
        <div className="conflict-viewer">
          <div className="file-head">
            <h2 id="conflict-title" className="path mono" title={path}>
              {path}
            </h2>
            <div className="spacer" />
            <div className="find-box" role="search">
              <Search size={14} aria-hidden="true" />
              <input
                ref={searchRef}
                className="input"
                aria-label={t("conflict.search")}
                placeholder={`${t("conflict.search")} (Ctrl+F)`}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setHit(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    step(e.shiftKey ? -1 : 1);
                  } else if (e.key === "Escape" && query) {
                    // The first Esc clears the search; the next one closes the viewer.
                    e.preventDefault();
                    e.stopPropagation();
                    setQuery("");
                    setHit(0);
                  }
                }}
              />
              <span className="muted mono" aria-live="polite">
                {query ? (hits.length > 0 ? t("conflict.findCount", { current: current + 1, total: hits.length }) : t("files.noMatches")) : ""}
              </span>
              <button className="btn ghost icon-btn" onClick={() => step(-1)} disabled={hits.length === 0} aria-label={t("files.prev")} title={`${t("files.prev")} (Shift+Enter, Shift+F3)`}>
                <ChevronUp size={14} />
              </button>
              <button className="btn ghost icon-btn" onClick={() => step(1)} disabled={hits.length === 0} aria-label={t("files.next")} title={`${t("files.next")} (Enter, F3)`}>
                <ChevronDown size={14} />
              </button>
            </div>
            {view !== "compare" && (
              <div className="change-nav" role="group" aria-label={t("conflict.blocks")}>
                <button className="btn icon-btn" onClick={() => goTo(block - 1)} disabled={blocks.length === 0 || block <= 0} aria-label={t("conflict.prev")} title={t("conflict.prev")}>
                  <ArrowUp size={16} />
                </button>
                <span className="mono" aria-live="polite">
                  {blocks.length === 0 ? t("conflict.noneShort") : t("conflict.blockOf", { n: block + 1, total: blocks.length })}
                </span>
                <button className="btn icon-btn" onClick={() => goTo(block + 1)} disabled={blocks.length === 0 || block >= blocks.length - 1} aria-label={t("conflict.next")} title={t("conflict.next")}>
                  <ArrowDown size={16} />
                </button>
              </div>
            )}
            {file?.eolMismatch && canResolveEol && (
              <button
                className="btn"
                onClick={() =>
                  onResolveLineEndings(path).then((f) => {
                    if (f) {
                      setFile(f);
                      setBlock(0);
                    }
                  })
                }
                disabled={resolving || loading}
                title={t("conflict.resolveEolHint")}
              >
                {resolving ? <LoaderCircle size={15} className="spin" /> : <WrapText size={15} />} {t("conflict.resolveEol")}
              </button>
            )}
            <button className="btn ghost" onClick={() => setReloadKey((k) => k + 1)} disabled={loading} title={t("conflict.reload")}>
              {loading ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />} {t("conflict.reload")}
            </button>
            <button className="btn" onClick={() => onOpenInEditor(path)}>
              <Code size={15} /> {t("conflict.openFile")}
            </button>
            <button
              className="btn icon-btn"
              onClick={() => setMaximized(!maximized)}
              aria-pressed={maximized}
              aria-label={maximized ? t("conflict.restore") : t("conflict.maximize")}
              title={maximized ? t("conflict.restore") : t("conflict.maximize")}
            >
              {maximized ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
            <button className="btn icon-btn" onClick={onClose} aria-label={t("common.close")} title={t("common.close")}>
              <X size={16} />
            </button>
          </div>
          <div className="conflict-bar">
            <div className="segmented" role="tablist" aria-label={t("conflict.view")}>
              {views.map((v) => (
                <button key={v.id} role="tab" aria-selected={view === v.id} className={`btn ghost${view === v.id ? " on" : ""}`} onClick={() => {
                    setView(v.id);
                    setHit(0);
                  }}>
                  {v.label}
                </button>
              ))}
            </div>
            {file && view !== "current" && (
              <p className="conflict-legend">
                <span className="legend del">{t("conflict.left", { label: file.targetLabel })}</span>
                <span className="legend add">{t("conflict.right", { label: file.incomingLabel })}</span>
              </p>
            )}
            {view === "compare" && textual && summary && (
              <p className="compare-summary mono" role="status">
                {t("conflict.compareSummary", { target: summary.onlyTarget, commit: summary.onlyCommit })}
              </p>
            )}
          </div>
          {(error || (view === "compare" && compareError)) && (
            <p className="error-text" role="alert">
              {error ?? compareError}
            </p>
          )}
          {note && (
            <p className={note.error ? "error-text" : "eol-note"} role="status">
              {note.text}
            </p>
          )}
          <div className="viewer-scroll" ref={bodyRef}>
            {body}
          </div>
        </div>
      )}
    </dialog>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Code, LoaderCircle, RefreshCw, WrapText, X } from "lucide-react";
import { api, ConflictFile, errorMessage } from "../api";
import { conflictRows, ConflictLine } from "../conflictModel";
import { useI18n } from "../i18n";

type View = "sides" | "current" | "target" | "incoming";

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

/**
 * A conflicted file of the paused session: target vs commit side by side for every
 * conflict block, the current worktree file, or either full version.
 */
export function ConflictViewer({ path, onClose, onOpenInEditor, onResolveLineEndings, canResolveEol, resolving, note }: Props) {
  const { t, te } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [file, setFile] = useState<ConflictFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<View>("sides");
  const [block, setBlock] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);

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
      setView("sides");
      setBlock(0);
    }
  }, [path]);

  const parsed = useMemo(() => (file?.working != null ? conflictRows(file.working) : null), [file]);
  const blocks = parsed?.blocks ?? [];

  const goTo = (index: number) => {
    setBlock(index);
    const attr = view === "sides" ? `[data-block="${index}"]` : `[data-line="${blocks[index]?.markerLine}"]`;
    bodyRef.current?.querySelector(attr)?.scrollIntoView({ block: "center" });
  };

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

  const cell = (line: ConflictLine | null, kind: string) =>
    line ? (
      <>
        <span className="num">{line.line}</span>
        <span className={`cell code ${kind}`}>{line.text}</span>
      </>
    ) : (
      <>
        <span className="num empty" />
        <span className="cell empty" />
      </>
    );

  const fullText = (content: string | null | undefined, marked?: Set<number>) =>
    content == null ? (
      <p className="viewer-note">{t("conflict.missing")}</p>
    ) : (
      <div className="diff-table full" role="table">
        {content
          .replace(/\n$/, "")
          .split("\n")
          .map((text, i) => (
            <div key={i} data-line={i + 1} className={`d-row${marked?.has(i + 1) ? " conflict-line" : ""}`} role="row">
              <span className="num">{i + 1}</span>
              <span className="cell code">{text.replace(/\r$/, "")}</span>
            </div>
          ))}
      </div>
    );

  let body: React.ReactNode = null;
  if (file && (file.binary || file.tooLarge)) {
    body = <p className="viewer-note">{file.binary ? t("conflict.binary") : t("conflict.tooLarge")}</p>;
  } else if (file && view === "sides") {
    body = !parsed ? (
      <p className="viewer-note">{t("conflict.missing")}</p>
    ) : (
      <>
        {blocks.length === 0 && <p className="viewer-note">{t("conflict.noMarkers")}</p>}
        <div className="diff-table split" role="table">
          {parsed.rows.map((r, i) => {
            if (r.kind === "same") {
              return (
                <div key={i} className="d-row" role="row">
                  {cell(r, "")}
                  {cell(r, "")}
                </div>
              );
            }
            const first = i === 0 || parsed.rows[i - 1].kind !== "conflict" || (parsed.rows[i - 1] as { block: number }).block !== r.block;
            return (
              <div key={i} data-block={first ? r.block : undefined} className={`d-row conflict-row${first ? " block-start" : ""}${r.block === block ? " current" : ""}`} role="row">
                {cell(r.left, "del")}
                {cell(r.right, "add")}
              </div>
            );
          })}
        </div>
      </>
    );
  } else if (file && view === "current") {
    body = fullText(file.working, conflictLines);
  } else if (file && view === "target") {
    body = fullText(file.target);
  } else if (file && view === "incoming") {
    body = fullText(file.incoming);
  }

  const views: { id: View; label: string }[] = [
    { id: "sides", label: t("conflict.viewSides") },
    { id: "current", label: t("conflict.viewCurrent") },
    { id: "target", label: t("conflict.viewTarget") },
    { id: "incoming", label: t("conflict.viewIncoming") },
  ];

  return (
    <dialog
      ref={ref}
      className="conflict-dialog"
      aria-labelledby="conflict-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {path && (
        <div className="conflict-viewer">
          <div className="file-head">
            <h2 id="conflict-title" className="path mono" title={path}>
              {path}
            </h2>
            <div className="spacer" />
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
            <button className="btn icon-btn" onClick={onClose} aria-label={t("common.close")} title={t("common.close")}>
              <X size={16} />
            </button>
          </div>
          <div className="conflict-bar">
            <div className="segmented" role="tablist" aria-label={t("conflict.view")}>
              {views.map((v) => (
                <button key={v.id} role="tab" aria-selected={view === v.id} className={`btn ghost${view === v.id ? " on" : ""}`} onClick={() => setView(v.id)}>
                  {v.label}
                </button>
              ))}
            </div>
            {file && view === "sides" && (
              <p className="conflict-legend">
                <span className="legend del">{t("conflict.left", { label: file.targetLabel })}</span>
                <span className="legend add">{t("conflict.right", { label: file.incomingLabel })}</span>
              </p>
            )}
          </div>
          {error && (
            <p className="error-text" role="alert">
              {error}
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

import { KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, FileText, LoaderCircle } from "lucide-react";
import { api, CodeMatch, CodeSearchResult, errorMessage } from "../api";
import { flattenRows, groupByFile, moveCursor, Row, splitHighlights, summaryOf, textRanges } from "../codeSearchModel";
import { useI18n } from "../i18n";

interface Props {
  repoRoot: string;
  /** The branch the Files tab shows; changing it runs the search again. */
  rev: string | null;
  /** Bumped to put the keyboard on the query input. */
  focusKey: number;
  hidden: boolean;
  onOpen: (match: CodeMatch) => void;
}

const DEBOUNCE_MS = 250;

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const dirName = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** Searches the content of every file of the Files tab branch (git grep, no checkout). */
export function CodeSearch({ repoRoot, rev, focusKey, hidden, onOpen }: Props) {
  const { t, te, lang } = useI18n();
  const [query, setQuery] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [include, setInclude] = useState("");
  const [result, setResult] = useState<CodeSearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [cursor, setCursor] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Only the newest request may update the panel; older answers are dropped.
  const seq = useRef(0);

  useEffect(() => {
    if (focusKey === 0) return;
    const id = window.setTimeout(() => inputRef.current?.select(), 0);
    return () => window.clearTimeout(id);
  }, [focusKey]);

  useEffect(() => {
    const id = ++seq.current;
    if (!rev || query.trim() === "") {
      setResult(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    const timer = window.setTimeout(() => {
      api
        .searchCode(repoRoot, rev, query, { matchCase, wholeWord, regex, include })
        .then((r) => {
          if (id !== seq.current) return;
          setResult(r);
          setError(null);
          setCollapsed(new Set());
          setCursor(-1);
        })
        .catch((e) => {
          if (id !== seq.current) return;
          setResult(null);
          setError(te(errorMessage(e)));
        })
        .finally(() => id === seq.current && setLoading(false));
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repoRoot, rev, query, matchCase, wholeWord, regex, include]);

  const groups = useMemo(() => groupByFile(result?.matches ?? []), [result]);
  const rows = useMemo(() => flattenRows(groups, collapsed), [groups, collapsed]);
  const summary = result ? summaryOf(result) : null;
  const fmt = (n: number) => n.toLocaleString(lang);

  const toggle = (path: string, open?: boolean) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      const shut = open === undefined ? !next.has(path) : !open;
      if (shut) next.add(path);
      else next.delete(path);
      return next;
    });

  const focusRow = (index: number) => {
    setCursor(index);
    window.setTimeout(() => listRef.current?.querySelector<HTMLElement>(`[data-row="${index}"]`)?.focus(), 0);
  };

  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const row: Row | undefined = rows[cursor];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (e.key === "ArrowUp" && cursor === 0) return inputRef.current?.focus();
      focusRow(moveCursor(cursor, e.key === "ArrowDown" ? 1 : -1, rows.length));
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      focusRow(e.key === "Home" ? 0 : rows.length - 1);
    } else if (e.key === "ArrowLeft" && row) {
      e.preventDefault();
      if (row.kind === "file") toggle(row.path, false);
      else focusRow(rows.findIndex((r) => r.kind === "file" && r.path === row.path));
    } else if (e.key === "ArrowRight" && row?.kind === "file") {
      e.preventDefault();
      toggle(row.path, true);
    }
  };

  const toggleButton = (on: boolean, set: (v: boolean) => void, label: string, text: string, cls: string) => (
    <button type="button" className={`btn ghost cs-toggle ${cls}${on ? " on" : ""}`} aria-pressed={on} aria-label={label} title={label} onClick={() => set(!on)}>
      {text}
    </button>
  );

  return (
    <div className="code-search" role="search" aria-label={t("codeSearch.label")} hidden={hidden}>
      <div className="cs-query">
        <input
          ref={inputRef}
          className="input"
          value={query}
          aria-label={t("codeSearch.label")}
          placeholder={t("codeSearch.placeholder", { branch: rev ?? "" })}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && rows.length > 0) {
              e.preventDefault();
              focusRow(0);
            }
          }}
        />
        {toggleButton(matchCase, setMatchCase, t("codeSearch.matchCase"), "Aa", "case")}
        {toggleButton(wholeWord, setWholeWord, t("codeSearch.wholeWord"), "ab", "word")}
        {toggleButton(regex, setRegex, t("codeSearch.regex"), ".*", "regex")}
      </div>
      <input className="input cs-include" value={include} aria-label={t("codeSearch.include")} placeholder={t("codeSearch.includePlaceholder")} onChange={(e) => setInclude(e.target.value)} />
      <div className="cs-summary muted" aria-live="polite">
        {loading && <LoaderCircle size={13} className="spin" aria-label={t("codeSearch.searching")} />}
        {error ? (
          <span className="error-text">{error}</span>
        ) : summary ? (
          <span>
            {t(summary.key, { results: fmt(summary.results), files: fmt(summary.files) })}
            {summary.truncated && ` · ${t("codeSearch.truncated", { count: fmt(summary.results) })}`}
          </span>
        ) : loading ? (
          <span>{t("codeSearch.searching")}</span>
        ) : (
          <span>{t("codeSearch.hint")}</span>
        )}
      </div>
      <div className="cs-results" ref={listRef} role="tree" aria-label={t("codeSearch.results")} onKeyDown={onListKey}>
        {rows.map((row, i) => {
          const tab = i === (cursor < 0 ? 0 : cursor) ? 0 : -1;
          if (row.kind === "file") {
            const open = !collapsed.has(row.path);
            return (
              <button type="button" key={`f:${row.path}`} data-row={i} role="treeitem" aria-expanded={open} tabIndex={tab} className="cs-file" title={row.path} onFocus={() => setCursor(i)} onClick={() => toggle(row.path)}>
                {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                <FileText size={14} aria-hidden="true" />
                <span className="name">{baseName(row.path)}</span>
                <span className="dir muted">{dirName(row.path)}</span>
                <span className="count mono">{row.count}</span>
              </button>
            );
          }
          const m = row.match;
          return (
            <button
              type="button"
              key={`m:${row.path}:${m.line}`}
              data-row={i}
              role="treeitem"
              tabIndex={tab}
              className="cs-match"
              title={`${row.path}:${m.line}`}
              onFocus={() => setCursor(i)}
              onClick={() => onOpen(m)}
            >
              <span className="num mono">{m.line}</span>
              <span className="text mono">
                {m.textOffset > 0 && "…"}
                {splitHighlights(m.text, textRanges(m)).map((s, k) => (s.hit ? <mark key={k} className="find-hit">{s.text}</mark> : <span key={k}>{s.text}</span>))}
                {m.cutEnd && "…"}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

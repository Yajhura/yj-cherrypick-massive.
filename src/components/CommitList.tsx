import { forwardRef, KeyboardEvent, MouseEvent, useEffect, useRef } from "react";
import { Code } from "lucide-react";
import { Commit } from "../api";
import { clickAction } from "../selection";
import { Display, StatusChip } from "./SessionPanel";
import { useI18n } from "../i18n";

/** The "chosen by" badge of a commit imported from teammates' files. */
export interface ChoiceMark {
  text: string;
  /** Every file and what it said, e.g. "Ana.xlsx: Yes, Luis.xlsx: No". */
  title: string;
  /** One file said yes and another no. */
  disagreement: boolean;
}

interface Props {
  commits: Commit[];
  /** Badges of commits chosen through "Import choices". */
  choiceMarks?: Map<string, ChoiceMark>;
  /** Status of commits that belong to the active cherry-pick session. */
  sessionStatus: Map<string, Display>;
  selected: Set<string>;
  activeIndex: number;
  onActivate: (index: number) => void;
  onToggle: (commit: Commit) => void;
  /** Selects every selectable commit between two rows, both included (Shift+click). */
  onSelectRange: (from: number, to: number) => void;
  onSelectAll: () => void;
  /** Opens a commit in the Code tab: Enter on the active row or the row's button. */
  onOpen: (index: number) => void;
  onClearSelection: () => void;
}

/** Commits that can never be cherry-picked are shown but not selectable. */
export function isSelectable(c: Commit) {
  return !c.isMerge;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Local time as `YYYY-MM-DD HH:mm`: sortable, compact and unambiguous across locales. */
export function formatDate(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const CommitList = forwardRef<HTMLDivElement, Props>(function CommitList(
  { commits, choiceMarks, sessionStatus, selected, activeIndex, onActivate, onToggle, onSelectRange, onSelectAll, onClearSelection, onOpen },
  ref,
) {
  const { t } = useI18n();
  const activeRow = useRef<HTMLDivElement>(null);
  // Row of the last toggle: Shift+click selects from here.
  const anchor = useRef<number | null>(null);

  useEffect(() => {
    anchor.current = null;
  }, [commits]);

  const toggleAt = (i: number, shift: boolean) => {
    const c = commits[i];
    onActivate(i);
    if (shift && anchor.current !== null) {
      onSelectRange(anchor.current, i);
    } else if (c && isSelectable(c)) {
      anchor.current = i;
      onToggle(c);
    }
  };

  useEffect(() => {
    activeRow.current?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const last = commits.length - 1;
    const move = (i: number) => {
      e.preventDefault();
      onActivate(Math.max(0, Math.min(last, i)));
    };
    switch (e.key) {
      case "ArrowDown":
      case "j":
        return move(activeIndex + 1);
      case "ArrowUp":
      case "k":
        return move(activeIndex - 1);
      case "Home":
        return move(0);
      case "End":
        return move(last);
      case "PageDown":
        return move(activeIndex + 15);
      case "PageUp":
        return move(activeIndex - 15);
      case " ":
      case "x":
        e.preventDefault();
        toggleAt(activeIndex, e.shiftKey);
        return;
      case "a":
        if (e.ctrlKey) {
          e.preventDefault();
          onSelectAll();
        }
        return;
      case "Enter":
        if (!e.ctrlKey && commits[activeIndex]) {
          e.preventDefault();
          onOpen(activeIndex);
        }
        return;
      case "Escape":
        onClearSelection();
        return;
    }
  };

  const activeId = commits[activeIndex] ? `commit-${commits[activeIndex].hash}` : undefined;

  const onRowClick = (e: MouseEvent, i: number) => {
    const action = clickAction(e);
    if (action === "activate") onActivate(i);
    else toggleAt(i, action === "range");
  };

  return (
    <div
      ref={ref}
      className={`list${sessionStatus.size > 0 ? " in-session" : ""}`}
      role="listbox"
      aria-label={t("list.label")}
      aria-multiselectable="true"
      aria-activedescendant={activeId}
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      <div className="list-head" role="presentation">
        {/* Shown only while something is selected: one click clears the selection. */}
        <span>
          {selected.size > 0 && (
            <input
              type="checkbox"
              className="clear-selection"
              checked
              tabIndex={-1}
              aria-label={t("list.clearSelection", { count: selected.size })}
              title={`${t("list.clearSelection", { count: selected.size })} (Esc)`}
              onChange={onClearSelection}
            />
          )}
        </span>
        <span aria-hidden="true">{selected.size > 0 ? t("filters.selected", { count: selected.size }) : t("list.subject")}</span>
        <span aria-hidden="true">{sessionStatus.size > 0 ? t("list.authorStatus") : t("list.author")}</span>
        <span aria-hidden="true">{t("list.hash")}</span>
        <span aria-hidden="true">{t("list.date")}</span>
        <span />
      </div>
      {commits.map((c, i) => {
        const selectable = isSelectable(c);
        const isSelected = selected.has(c.hash);
        const status = sessionStatus.get(c.hash);
        const mark = choiceMarks?.get(c.hash);
        return (
          <div
            key={c.hash}
            id={`commit-${c.hash}`}
            ref={i === activeIndex ? activeRow : undefined}
            role="option"
            aria-selected={isSelected}
            aria-disabled={!selectable}
            className={`row${i === activeIndex ? " active" : ""}${selectable ? "" : " disabled"}`}
            // Keeps Shift and Ctrl clicks from selecting text.
            onMouseDown={(e) => (e.shiftKey || e.ctrlKey) && e.preventDefault()}
            onClick={(e) => onRowClick(e, i)}
            onDoubleClick={(e) => !e.shiftKey && !e.ctrlKey && !e.metaKey && toggleAt(i, false)}
          >
            <input
              type="checkbox"
              tabIndex={-1}
              aria-label={t("list.select", { hash: c.shortHash })}
              checked={isSelected}
              disabled={!selectable}
              title={selectable ? undefined : t("list.mergeDisabled")}
              onClick={(e) => {
                e.stopPropagation();
                toggleAt(i, e.shiftKey);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
              onChange={() => undefined}
            />
            <span className="subject">
              {/* Tickets already in the subject are not repeated; body-only ones surface here. */}
              {c.tickets.filter((t) => !c.subject.includes(t)).slice(0, 2).map((t) => (
                <span key={t} className="badge ticket">
                  {t}
                </span>
              ))}
              <span className="text" title={c.subject}>
                {c.subject}
              </span>
              {c.isMerge && <span className="badge merge">{t("list.badgeMerge")}</span>}
              {c.alreadyInTarget && !status && <span className="badge applied">{t("list.badgeInTarget")}</span>}
              {mark && (
                <span className={`badge choice${mark.disagreement ? " disagree" : ""}`} title={mark.title}>
                  {mark.text}
                </span>
              )}
            </span>
            {/* During a session the author column carries the pick status, so the subject keeps its width. */}
            <span className="author" title={`${c.authorName} <${c.authorEmail}>`}>
              {status ? <StatusChip kind={status} /> : c.authorName}
            </span>
            <span className="mono muted">{c.shortHash}</span>
            <span className="date mono" title={formatDate(c.date)}>
              {formatDate(c.date).slice(0, 10)}
              <span className="time">{formatDate(c.date).slice(10)}</span>
            </span>
            <button
              className="btn ghost icon-btn view-btn"
              tabIndex={-1}
              aria-label={t("list.viewChanges", { hash: c.shortHash })}
              title={`${t("list.viewChanges", { hash: c.shortHash })} (Enter)`}
              onClick={(e) => {
                e.stopPropagation();
                onActivate(i);
                onOpen(i);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <Code size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
});

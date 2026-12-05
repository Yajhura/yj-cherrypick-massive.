import { KeyboardEvent, useEffect, useRef, useState } from "react";
import { FolderOpen, FolderGit2, LoaderCircle, Plus, X } from "lucide-react";
import { useI18n } from "../i18n";
import { findTab, moveCursor, recentMenu, samePath } from "../repoTabs";
import { repoName } from "../runHistoryModel";

interface Props {
  roots: string[];
  active: string | null;
  /** The recent repositories offered by the "+" menu, newest first. */
  recents: string[];
  /** The repo that owns the cherry-pick session or queue. */
  runRepo: string | null;
  /** The run is live (not finished); a stop also marks it as needing the user. */
  runActive: boolean;
  runStopped: boolean;
  opening: boolean;
  onSelect: (root: string) => void;
  onClose: (root: string) => void;
  /** Opens a recent repository in a new tab. */
  onOpenRecent: (path: string) => void;
  /** Shows the folder picker. */
  onBrowse: () => void;
}

/** One tab per open repository, like a browser; Ctrl+Tab and Ctrl+Shift+Tab cycle them. */
export function RepoTabs({ roots, active, recents, runRepo, runActive, runStopped, opening, onSelect, onClose, onOpenRecent, onBrowse }: Props) {
  const { t } = useI18n();
  return (
    <div className="repo-tabs" role="tablist" aria-label={t("repoTabs.label")}>
      {roots.map((root) => {
        const name = repoName(root) || root;
        const selected = samePath(root, active);
        const owner = runActive && samePath(root, runRepo);
        return (
          <div key={root} className={`repo-tab${selected ? " active" : ""}`}>
            <button role="tab" aria-selected={selected} className="repo-tab-name" title={t("repoTabs.switchHint", { path: root })} onClick={() => onSelect(root)}>
              {owner && (
                <span className={`run-dot${runStopped ? " alert" : ""}`} title={runStopped ? t("tabs.needsYou") : t("repoTabs.running")}>
                  <span className="sr-only">{runStopped ? t("tabs.needsYou") : t("repoTabs.running")}</span>
                </span>
              )}
              {name}
            </button>
            <button className="repo-tab-close" aria-label={t("repoTabs.close", { name })} title={t("repoTabs.close", { name })} onClick={() => onClose(root)}>
              <X size={13} />
            </button>
          </div>
        );
      })}
      <AddMenu roots={roots} recents={recents} opening={opening} onSelect={onSelect} onOpenRecent={onOpenRecent} onBrowse={onBrowse} />
    </div>
  );
}

interface AddMenuProps {
  roots: string[];
  recents: string[];
  opening: boolean;
  onSelect: (root: string) => void;
  onOpenRecent: (path: string) => void;
  onBrowse: () => void;
}

/** The "+" button and its menu: recent repositories (open ones only switch tabs) and "Browse folder…". */
function AddMenu({ roots, recents, opening, onSelect, onOpenRecent, onBrowse }: AddMenuProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  // The tab strip scrolls sideways, so the menu is placed with fixed coordinates to escape its clipping.
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const entries = recentMenu(recents, roots);
  // The recent entries, then "Browse folder…".
  const count = entries.length + 1;
  itemsRef.current.length = count;

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };

  const show = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setPos({ left: Math.max(8, Math.min(rect.left, window.innerWidth - 380)), top: rect.bottom + 4 });
    setOpen(true);
  };

  // Opening moves focus to the first item.
  useEffect(() => {
    if (open) itemsRef.current[0]?.focus();
  }, [open]);

  // A click outside closes the menu.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  const pick = (path: string, isOpen: boolean) => {
    close(false);
    if (isOpen) {
      const i = findTab(roots, path);
      if (i >= 0) return onSelect(roots[i]);
    }
    onOpenRecent(path);
  };

  const browse = () => {
    close(false);
    onBrowse();
  };

  const onMenuKey = (e: KeyboardEvent) => {
    const current = itemsRef.current.findIndex((el) => el === document.activeElement);
    let next = -2;
    if (e.key === "ArrowDown") next = moveCursor(current, 1, count);
    else if (e.key === "ArrowUp") next = moveCursor(current, -1, count);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = count - 1;
    else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      return close(true);
    } else if (e.key === "Tab") return setOpen(false);
    if (next === -2) return;
    e.preventDefault();
    itemsRef.current[next]?.focus();
  };

  return (
    <div className="repo-tab-add-wrap" ref={wrapRef}>
      <button
        ref={buttonRef}
        className="repo-tab-add"
        onClick={() => (open ? close(false) : show())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            show();
          }
        }}
        disabled={opening}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("repoTabs.add")}
        title={t("repoTabs.add")}
      >
        {opening ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />}
      </button>
      {open && (
        <div className="menu repo-add-menu" role="menu" aria-label={t("repoTabs.recentLabel")} style={{ left: pos.left, top: pos.top }} onKeyDown={onMenuKey}>
          {entries.length > 0 ? (
            <div className="menu-heading" aria-hidden="true">
              {t("start.recent")}
            </div>
          ) : (
            <p className="empty">{t("repoTabs.noRecent")}</p>
          )}
          {entries.map((entry, i) => {
            const name = repoName(entry.path) || entry.path;
            return (
              <button
                key={entry.path}
                ref={(el) => {
                  itemsRef.current[i] = el;
                }}
                role="menuitem"
                disabled={opening}
                title={entry.open ? t("repoTabs.recentOpenHint", { path: entry.path }) : entry.path}
                onClick={() => pick(entry.path, entry.open)}
              >
                <FolderGit2 size={16} aria-hidden="true" />
                <span className="recent-text">
                  <span className="recent-name">{name}</span>
                  <small className="recent-path">{entry.path}</small>
                </span>
                {entry.open && <span className="badge">{t("repoTabs.openBadge")}</span>}
              </button>
            );
          })}
          {entries.length > 0 && <div className="menu-sep" role="separator" />}
          <button
            ref={(el) => {
              itemsRef.current[entries.length] = el;
            }}
            role="menuitem"
            disabled={opening}
            onClick={browse}
          >
            <FolderOpen size={16} aria-hidden="true" /> {t("repoTabs.browse")}
          </button>
        </div>
      )}
    </div>
  );
}

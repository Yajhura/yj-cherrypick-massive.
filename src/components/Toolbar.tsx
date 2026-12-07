import { useEffect, useRef, useState } from "react";
import { ChevronDown, Download, FileSpreadsheet, FileText, FolderOpen, PanelRightClose, PanelRightOpen, RefreshCw, Settings, Table } from "lucide-react";
import { ExportFormat } from "../api";
import { Key, useI18n } from "../i18n";

interface Props {
  repoRoot: string;
  branch: string | null;
  fetching: boolean;
  visibleCount: number;
  /** Commits selected in the list; 0 disables "Selected" in the Export menu. */
  selectedCount: number;
  onOpenRepo: () => void;
  /** Shows the repository folder in Windows Explorer. */
  onRevealRepo: () => void;
  onFetch: () => void;
  onExport: (format: ExportFormat, scope: ExportScope) => void;
  onSettings: () => void;
  /** null hides the toggle (the Cherry-pick tab has no changes panel). */
  showChanges: boolean | null;
  onToggleChanges: () => void;
}

/** What the Export menu writes: the selected commits or every commit the list shows. */
export type ExportScope = "selected" | "visible";

const formats: { format: ExportFormat; label: Key; Icon: typeof Table }[] = [
  { format: "xlsx", label: "toolbar.exportXlsx", Icon: FileSpreadsheet },
  { format: "csv", label: "toolbar.exportCsv", Icon: Table },
  { format: "markdown", label: "toolbar.exportMd", Icon: FileText },
  { format: "txt", label: "toolbar.exportTxt", Icon: FileText },
];

function repoName(root: string) {
  return root.split(/[\\/]/).filter(Boolean).pop() ?? root;
}

export function Toolbar(props: Props) {
  const { t } = useI18n();
  const { repoRoot, branch, fetching, visibleCount, selectedCount } = props;
  const changesLabel = props.showChanges ? t("toolbar.hideChanges") : t("toolbar.showChanges");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menuOpen]);

  return (
    <header className="toolbar">
      <div className="repo">
        <button className="repo-name" onClick={props.onRevealRepo} title={t("toolbar.revealTitle", { path: repoRoot })}>
          {repoName(repoRoot)}
        </button>
        <small title={repoRoot}>{branch ?? t("toolbar.noBranch")}</small>
      </div>
      <button className="btn" onClick={props.onOpenRepo} title={t("toolbar.openTitle")}>
        <FolderOpen size={16} /> {t("toolbar.open")}
      </button>
      <button className="btn" onClick={props.onFetch} disabled={fetching} title={t("toolbar.fetchTitle")}>
        <RefreshCw size={16} className={fetching ? "spin" : undefined} /> {fetching ? t("toolbar.fetching") : t("toolbar.fetch")}
      </button>
      <div className="spacer" />
      <div className="menu-wrap" ref={menuRef}>
        <button
          className="btn"
          disabled={visibleCount === 0 && selectedCount === 0}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((o) => !o)}
          title={t("toolbar.exportTitle")}
        >
          <Download size={16} /> {t("toolbar.export")} {visibleCount > 0 ? visibleCount : ""} <ChevronDown size={14} />
        </button>
        {menuOpen && (
          <div className="menu export-menu" role="menu" onKeyDown={(e) => e.key === "Escape" && setMenuOpen(false)}>
            {formats.map(({ format, label, Icon }) => (
              <div key={format} className="export-row" role="group" aria-label={t(label)}>
                <span className="export-format">
                  <Icon size={16} aria-hidden="true" /> {t(label)}
                </span>
                {(["selected", "visible"] as const).map((scope) => {
                  const count = scope === "selected" ? selectedCount : visibleCount;
                  return (
                    <button
                      key={scope}
                      role="menuitem"
                      disabled={count === 0}
                      autoFocus={format === "xlsx" && scope === (selectedCount > 0 ? "selected" : "visible")}
                      title={scope === "selected" && count === 0 ? t("toolbar.exportNoSelection") : undefined}
                      aria-label={`${t(label)}: ${t(scope === "selected" ? "toolbar.exportSelected" : "toolbar.exportVisible", { count })}`}
                      onClick={() => {
                        setMenuOpen(false);
                        props.onExport(format, scope);
                      }}
                    >
                      {t(scope === "selected" ? "toolbar.exportSelected" : "toolbar.exportVisible", { count })}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </div>
      {props.showChanges !== null && (
      <button
        className="btn ghost icon-btn"
        onClick={props.onToggleChanges}
        aria-pressed={props.showChanges}
        aria-label={changesLabel}
        title={`${changesLabel} (Ctrl+D)`}
      >
        {props.showChanges ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
      </button>
      )}
      <button className="btn ghost icon-btn" onClick={props.onSettings} aria-label={t("toolbar.settings")} title={t("toolbar.settings")}>
        <Settings size={16} />
      </button>
    </header>
  );
}

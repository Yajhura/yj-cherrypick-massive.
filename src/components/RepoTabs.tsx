import { LoaderCircle, Plus, X } from "lucide-react";
import { useI18n } from "../i18n";
import { samePath } from "../repoTabs";
import { repoName } from "../runHistoryModel";

interface Props {
  roots: string[];
  active: string | null;
  /** The repo that owns the cherry-pick session or queue. */
  runRepo: string | null;
  /** The run is live (not finished); a stop also marks it as needing the user. */
  runActive: boolean;
  runStopped: boolean;
  opening: boolean;
  onSelect: (root: string) => void;
  onClose: (root: string) => void;
  onOpen: () => void;
}

/** One tab per open repository, like a browser; Ctrl+Tab and Ctrl+Shift+Tab cycle them. */
export function RepoTabs({ roots, active, runRepo, runActive, runStopped, opening, onSelect, onClose, onOpen }: Props) {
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
      <button className="repo-tab-add" onClick={onOpen} disabled={opening} aria-label={t("repoTabs.add")} title={t("repoTabs.add")}>
        {opening ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />}
      </button>
    </div>
  );
}

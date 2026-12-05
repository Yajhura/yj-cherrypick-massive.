import { Fragment, useCallback, useEffect, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { ChevronDown, ChevronRight, CircleCheck, CircleMinus, CircleX, Copy, OctagonAlert, RefreshCw, Trash2 } from "lucide-react";
import { api, errorMessage, PickStatus, RunOutcome, RunRecord } from "../api";
import { Key, useI18n } from "../i18n";
import { runCounts, runsOfRepo } from "../runHistoryModel";
import { formatDate } from "./CommitList";

const OUTCOMES: Record<RunOutcome, { text: Key; Icon: typeof CircleCheck; cls: string }> = {
  pushed: { text: "runs.pushed", Icon: CircleCheck, cls: "applied" },
  nothingToPush: { text: "runs.nothingToPush", Icon: CircleMinus, cls: "empty" },
  pushFailed: { text: "runs.pushFailed", Icon: OctagonAlert, cls: "failed" },
  aborted: { text: "runs.aborted", Icon: CircleX, cls: "skipped" },
};

const STATUSES: Record<PickStatus, Key> = {
  applied: "status.applied",
  empty: "status.empty",
  skipped: "status.skipped",
  pending: "status.pending",
};

interface Props {
  /** The tab is visible: the list reloads each time it becomes active. */
  active: boolean;
  /** Changes when a run finishes, so a visible list reloads too. */
  refreshKey: string;
  /** The repository of this tab: only its runs are listed. */
  repo: string;
  notify: (text: string, error?: boolean) => void;
}

/** The finished cherry-pick runs of this tab's repository, newest first. */
export function RunHistory({ active, refreshKey, repo, notify }: Props) {
  const { t, te } = useI18n();
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setRuns(await api.listRuns());
    } catch (e) {
      setError(te(errorMessage(e)));
    } finally {
      setLoading(false);
    }
  }, [te]);

  useEffect(() => {
    if (active) load();
  }, [active, refreshKey, load]);

  const shown = runsOfRepo(runs, repo);

  const toggle = (id: string) =>
    setExpanded((all) => {
      const next = new Set(all);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const remove = async (id: string) => {
    try {
      await api.removeRun(id);
      setRuns((all) => all.filter((r) => r.id !== id));
    } catch (e) {
      notify(te(errorMessage(e)), true);
    }
  };

  /** Removes this repository's runs one by one; the runs of other repositories stay. */
  const clearRepo = async () => {
    const ids = shown.map((r) => r.id);
    const confirmed = await ask(t("runs.clearBody", { count: ids.length }), {
      title: t("runs.clearTitle"),
      kind: "warning",
      okLabel: t("runs.clear"),
      cancelLabel: t("common.cancel"),
    });
    if (!confirmed) return;
    setClearing(true);
    const removed = new Set<string>();
    try {
      for (const id of ids) {
        await api.removeRun(id);
        removed.add(id);
      }
    } catch (e) {
      notify(te(errorMessage(e)), true);
    } finally {
      setRuns((all) => all.filter((r) => !removed.has(r.id)));
      setExpanded((all) => new Set([...all].filter((id) => !removed.has(id))));
      setClearing(false);
    }
  };

  const copy = (branch: string) => navigator.clipboard.writeText(branch).then(() => notify(t("app.copied")));

  return (
    <section className="runs" aria-label={t("runs.label")}>
      <div className="branches-bar">
        <span className="muted">{t("runs.count", { count: shown.length })}</span>
        <div className="spacer" />
        <button className="btn ghost" onClick={load} disabled={loading} title={t("runs.reload")} aria-label={t("runs.reload")}>
          <RefreshCw size={16} className={loading ? "spin" : undefined} />
        </button>
        <button className="btn" onClick={clearRepo} disabled={shown.length === 0 || clearing}>
          <Trash2 size={16} /> {t("runs.clear")}
        </button>
      </div>
      {error && (
        <div className="notice error" role="alert">
          <span className="grow">{error}</span>
        </div>
      )}
      {shown.length === 0 && !error ? (
        <div className="placeholder">
          <h2>{t("runs.empty")}</h2>
          <p>{t("runs.emptyBody")}</p>
        </div>
      ) : (
        <div className="cp-table" role="table" aria-label={t("runs.label")}>
          <div className="run-row cp-th" role="row">
            <span role="columnheader" />
            <span role="columnheader">{t("list.date")}</span>
            <span role="columnheader">{t("dialog.onto")}</span>
            <span role="columnheader">{t("queue.branch")}</span>
            <span role="columnheader">{t("list.status")}</span>
            <span role="columnheader">{t("queue.commits")}</span>
            <span role="columnheader" />
          </div>
          {shown.map((run) => {
            const open = expanded.has(run.id);
            const { text, Icon, cls } = OUTCOMES[run.outcome];
            const counts = runCounts(run);
            return (
              <Fragment key={run.id}>
                <div className={`run-row${open ? " open" : ""}`} role="row">
                  <span>
                    <button
                      className="btn ghost icon-btn"
                      aria-expanded={open}
                      aria-label={t(open ? "runs.collapse" : "runs.expand", { branch: run.branch })}
                      onClick={() => toggle(run.id)}
                    >
                      {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                    </button>
                  </span>
                  <span className="mono">{formatDate(run.finishedAt)}</span>
                  <span className="mono ellipsis" title={run.target}>
                    {run.target}
                  </span>
                  <span className="mono ellipsis branch-cell" title={run.branch}>
                    <span className="ellipsis">{run.branch}</span>
                    <button className="btn ghost icon-btn" onClick={() => copy(run.branch)} title={t("session.copyBranch")} aria-label={t("session.copyBranch")}>
                      <Copy size={14} />
                    </button>
                  </span>
                  <span>
                    <span className={`status ${cls}`} title={run.pushError ? te(run.pushError) : undefined}>
                      <Icon size={13} aria-hidden="true" />
                      {t(text)}
                    </span>
                  </span>
                  <span className="muted">{t("queue.counts", counts)}</span>
                  <span>
                    <button className="btn ghost icon-btn" onClick={() => remove(run.id)} title={t("runs.remove")} aria-label={t("runs.remove")}>
                      <Trash2 size={14} />
                    </button>
                  </span>
                </div>
                {open && (
                  <div className="run-commits" role="row">
                    <div role="cell">
                      {run.pushError && <p className="error-text">{te(run.pushError)}</p>}
                      <table>
                        <thead>
                          <tr>
                            <th>{t("list.hash")}</th>
                            <th>{t("list.subject")}</th>
                            <th>{t("list.author")}</th>
                            <th>{t("list.status")}</th>
                            <th>{t("runs.newHash")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {run.commits.map((c) => (
                            <tr key={c.hash}>
                              <td className="mono" title={c.hash}>
                                {c.hash.slice(0, 8)}
                              </td>
                              <td className="ellipsis" title={c.subject}>
                                {c.subject}
                              </td>
                              <td>{c.author}</td>
                              <td>
                                <span className={`status ${c.status}`}>{t(STATUSES[c.status])}</span>
                              </td>
                              <td className="mono" title={c.newHash ?? undefined}>
                                {c.newHash ? c.newHash.slice(0, 8) : "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </Fragment>
            );
          })}
        </div>
      )}
    </section>
  );
}

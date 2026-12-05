import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { ChevronDown, ChevronRight, CircleCheck, CircleMinus, CircleX, Copy, OctagonAlert, RefreshCw, Trash2 } from "lucide-react";
import { api, errorMessage, PickStatus, RunOutcome, RunRecord } from "../api";
import { Key, useI18n } from "../i18n";
import { defaultRepoFilter, filterByRepo, repoName, repoOptions, runCounts } from "../runHistoryModel";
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
  openRepo: string | null;
  notify: (text: string, error?: boolean) => void;
}

/** Finished cherry-pick runs, newest first, with a repository filter. */
export function RunHistory({ active, refreshKey, openRepo, notify }: Props) {
  const { t, te } = useI18n();
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // undefined = not chosen yet: start on the open repository when it has runs.
  const [repoFilter, setRepoFilter] = useState<string | null | undefined>(undefined);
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

  // A different open repository picks its default filter again.
  useEffect(() => setRepoFilter(undefined), [openRepo]);

  const repos = useMemo(() => repoOptions(runs), [runs]);
  const filter = repoFilter === undefined ? defaultRepoFilter(runs, openRepo) : repoFilter !== null && !repos.includes(repoFilter) ? null : repoFilter;
  const shown = filterByRepo(runs, filter);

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

  const clearAll = async () => {
    const confirmed = await ask(t("runs.clearBody", { count: runs.length }), {
      title: t("runs.clearTitle"),
      kind: "warning",
      okLabel: t("runs.clear"),
      cancelLabel: t("common.cancel"),
    });
    if (!confirmed) return;
    try {
      await api.clearRuns();
      setRuns([]);
      setExpanded(new Set());
    } catch (e) {
      notify(te(errorMessage(e)), true);
    }
  };

  const copy = (branch: string) => navigator.clipboard.writeText(branch).then(() => notify(t("app.copied")));

  return (
    <section className="runs" aria-label={t("runs.label")}>
      <div className="branches-bar">
        <label className="runs-filter">
          <span>{t("runs.repo")}</span>
          <select value={filter ?? ""} onChange={(e) => setRepoFilter(e.target.value === "" ? null : e.target.value)}>
            <option value="">{t("runs.allRepos")}</option>
            {repos.map((r) => (
              <option key={r} value={r} title={r}>
                {repoName(r)}
              </option>
            ))}
          </select>
        </label>
        <span className="muted">{t("runs.count", { count: shown.length })}</span>
        <div className="spacer" />
        <button className="btn ghost" onClick={load} disabled={loading} title={t("runs.reload")} aria-label={t("runs.reload")}>
          <RefreshCw size={16} className={loading ? "spin" : undefined} />
        </button>
        <button className="btn" onClick={clearAll} disabled={runs.length === 0}>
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
            <span role="columnheader">{t("runs.repo")}</span>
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
                  <span className="ellipsis" title={run.repo}>
                    {repoName(run.repo)}
                  </span>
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

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ask, open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { ArrowRightLeft, Cherry, Code, Columns3, FileSpreadsheet, FolderTree, History, Info, ListChecks, OctagonAlert, Plus, TriangleAlert } from "lucide-react";
import { api, Branch, Commit, errorMessage, ExportFormat, OpenedRepo, Queue, Session, Settings } from "../api";
import { addToBasket, Basket, columnBranch, emptyBasket, isQueueActive, loadIntoBasket, orderByDate, progressOf, targetsDone } from "../basket";
import { useBranchView, useCommitDetail } from "../hooks";
import { explorerStart } from "../explorerModel";
import { samePath } from "../repoTabs";
import { repoName } from "../runHistoryModel";
import { useI18n } from "../i18n";
import { addVotes, badgeOf, ChoiceSheet, ChoiceSummary, ChoiceVotes, inListOrder, notInList, toCheck, votesTitle } from "../choicesModel";
import { ExportScope, Toolbar } from "./Toolbar";
import { ImportChoicesDialog } from "./ImportChoicesDialog";
import { ChoiceMark } from "./CommitList";
import { BranchPane } from "./BranchPane";
import { BranchColumn } from "./BranchColumn";
import { FilesTab } from "./FilesTab";
import { FileSearch } from "./FileSearch";
import { RunHistory } from "./RunHistory";
import { CommitDetail } from "./CommitDetail";
import { Display, displayOf, SessionPanel } from "./SessionPanel";
import { CherryPickSetup } from "./CherryPickSetup";
import { QueueStrip, QueueSummary } from "./QueueView";
import { CodeViewer } from "./CodeViewer";

export type Tab = "history" | "cherry-pick" | "code" | "branches" | "files" | "runs";

/** The Branches tab shows 2 to 4 columns. */
const MIN_COLUMNS = 2;
const MAX_COLUMNS = 4;
let nextColumnId = 1;

const extensions: Record<ExportFormat, string> = { xlsx: "xlsx", csv: "csv", markdown: "md", txt: "txt" };

// Per-machine UI preferences; storage may be unavailable, which only loses the preference.
function readPref(key: string): string | null {
  try {
    return window.localStorage.getItem(`cpm.${key}`);
  } catch {
    return null;
  }
}

function writePref(key: string, value: string) {
  try {
    window.localStorage.setItem(`cpm.${key}`, value);
  } catch {
    // Ignore: the preference is a convenience.
  }
}

function defaultSource(branches: Branch[]): string | null {
  for (const name of ["origin/develop", "origin/main", "origin/master"]) {
    if (branches.some((b) => b.name === name)) return name;
  }
  return branches.find((b) => b.isRemote)?.name ?? branches[0]?.name ?? null;
}

/** The single cherry-pick session/queue of the app, owned by the shell and shared by every tab. */
export interface RunControl {
  session: Session | null;
  queue: Queue | null;
  /** The repo the session or queue belongs to. */
  owner: string | null;
  /** A live run: an unfinished session or an active queue. */
  live: boolean;
  sessionActive: boolean;
  stopped: boolean;
  busy: boolean;
  error: string | null;
  /** Bumped when a run is dismissed, so lists reload. */
  reloadKey: number;
  /** Changes whenever a run ends, so the Runs tab reloads. */
  runsKey: string;
  /** Resolves null when the basket was used (the queue started), else the error to show in the setup. */
  start: (repo: string, hashes: string[], targets: { target: string; branch: string }[]) => Promise<string | null>;
  runSession: (action: () => Promise<Session>) => void;
  resumeQueue: () => void;
  dismissQueue: () => void;
  abort: () => void;
  dismiss: () => void;
  setError: (error: string) => void;
}

interface Props {
  repo: OpenedRepo;
  initialTab: Tab;
  /** Only the active workspace is visible and handles shortcuts and focus. */
  active: boolean;
  /** A dialog of the shell is open: shortcuts are off. */
  blocked: boolean;
  settings: Settings;
  run: RunControl;
  notify: (text: string, error?: boolean) => void;
  onOpenRepo: () => void;
  onSettings: () => void;
  onSwitchRepo: (root: string) => void;
  /** Reports the visible tab of the active workspace. */
  onTab: (tab: Tab) => void;
}

/**
 * One open repository with its own tabs, filters, selection, basket, columns and Files branch.
 * Every open repo keeps its workspace mounted (hidden when inactive), so switching keeps its state.
 */
export function RepoWorkspace({ initialTab, active, blocked, settings, run, notify, onOpenRepo, onSettings, onSwitchRepo, onTab, ...props }: Props) {
  const { t, te } = useI18n();
  const fail = (e: unknown) => te(errorMessage(e));
  const ids = useId();
  const [repo, setRepo] = useState<OpenedRepo>(props.repo);
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(props.repo.fetchError);
  const [localReload, setLocalReload] = useState(0);
  // Both only grow, so the sum changes whenever either does.
  const reloadKey = localReload + run.reloadKey;
  const [columns, setColumns] = useState<{ id: number; initial: string | null }[]>(() => {
    const first = columnBranch(props.repo.branches, []);
    return [
      { id: nextColumnId++, initial: first },
      { id: nextColumnId++, initial: columnBranch(props.repo.branches, first ? [first] : []) },
    ];
  });
  // Files tab: the branch it reads, its file list and the open file. F1 searches that list.
  const [explorerRev, setExplorerRev] = useState<string | null>(() => explorerStart(props.repo.branches, settings.explorerBranch));
  const [explorerPath, setExplorerPath] = useState<string | null>(null);
  const [files, setFiles] = useState<string[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  // Bumped by Ctrl+Shift+F: the Files tab shows its code search and focuses it.
  const [codeSearchRequest, setCodeSearchRequest] = useState(0);
  // The Code tab follows the History list, or the list of the column it was opened from.
  const [codeList, setCodeList] = useState<{ commits: Commit[]; index: number } | null>(null);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [basket, setBasket] = useState<Basket>(emptyBasket);
  const [startError, setStartError] = useState<string | null>(null);
  const [showChanges, setShowChangesState] = useState(() => readPref("showChanges") !== "false");
  const setShowChanges = (value: boolean) => {
    setShowChangesState(value);
    writePref("showChanges", String(value));
  };
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const history = useBranchView(repo.root, settings.ticketPattern, reloadKey);
  const { source, filters, selected, visible, safeIndex, active: activeCommit } = history;
  const { detail, loading: detailLoading, error: detailError } = useCommitDetail(repo.root, activeCommit, visible[safeIndex + 1] ?? null, settings.ignoreCrAtEol);

  // Import choices: what each teammate's file said, by commit. It lives with the History
  // selection, so clearing the selection (or changing branch) forgets it too.
  const [choiceVotes, setChoiceVotes] = useState<ChoiceVotes>(() => new Map());
  const [choiceFile, setChoiceFile] = useState<{ name: string; sheet: ChoiceSheet } | null>(null);
  useEffect(() => {
    if (selected.size === 0) setChoiceVotes((v) => (v.size === 0 ? v : new Map()));
  }, [selected.size]);
  const selectedHashes = useMemo(() => new Set(selected.keys()), [selected]);
  const choiceMarks = useMemo(() => {
    const marks = new Map<string, ChoiceMark>();
    for (const [hash, votes] of choiceVotes) {
      const badge = badgeOf(votes);
      if (!badge) continue;
      const names = badge.chosenBy.join(", ");
      marks.set(hash, {
        text: t(badge.disagreement ? "choices.badgeDisagree" : "choices.badge", { names }),
        title: votesTitle(votes, t("choices.yes"), t("choices.no")),
        disagreement: badge.disagreement,
      });
    }
    return marks;
  }, [choiceVotes, t]);
  const outsideList = useMemo(
    () => notInList(choiceVotes, selectedHashes, new Set(visible.map((c) => c.hash))),
    [choiceVotes, selectedHashes, visible],
  );

  const importChoices = async () => {
    const path = await openDialog({ title: t("choices.fileTitle"), filters: [{ name: t("choices.fileFilter"), extensions: ["xlsx", "xlsm", "xls", "csv"] }] });
    if (typeof path !== "string") return;
    try {
      const sheet = await api.readChoices(path);
      setChoiceFile({ name: path.split(/[\\/]/).pop() ?? path, sheet });
    } catch (e) {
      notify(fail(e), true);
    }
  };

  /** Checks the yes commits on top of the user's own selection; nothing is ever unchecked. */
  const applyChoices = (summary: ChoiceSummary<Commit>) => {
    const add = toCheck(summary, selectedHashes);
    add.forEach(history.toggle);
    setChoiceVotes((v) => addVotes(v, summary));
    setChoiceFile(null);
    notify(t("choices.applied", { file: summary.file, count: add.length }));
  };

  // A new tab starts on the default branch, on today's commits.
  useEffect(() => {
    history.reset(defaultSource(props.repo.branches));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The shell needs the visible tab of the active workspace (e.g. to toast a stop elsewhere).
  useEffect(() => {
    if (active) onTab(tab);
  }, [active, tab, onTab]);

  // Coming back to a tab puts the keyboard on its commit list, not on a hidden element.
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current && tab === "history") listRef.current?.focus({ preventScroll: true });
    wasActive.current = active;
  }, [active, tab]);

  useEffect(() => {
    if (!explorerRev) return setFiles([]);
    let stale = false;
    setFilesLoading(true);
    setFilesError(null);
    api
      .listFiles(repo.root, explorerRev)
      .then((list) => !stale && setFiles(list))
      .catch((e) => {
        if (stale) return;
        setFiles([]);
        setFilesError(fail(e));
      })
      .finally(() => !stale && setFilesLoading(false));
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo.root, explorerRev, reloadKey]);

  /** Opens a commit given by hash (from blame or file history) in the Code tab. */
  const openCommitByHash = async (hash: string) => {
    try {
      const found = await api.lookupCommits(repo.root, hash, settings.ticketPattern);
      if (found.commits.length === 0) return notify(t("files.mergeCommit", { hash: hash.slice(0, 8) }), true);
      setCodeList({ commits: found.commits, index: 0 });
      setTab("code");
    } catch (e) {
      notify(fail(e), true);
    }
  };

  // The session and queue belong to one repo; other tabs only point to it.
  const mine = samePath(run.owner, repo.root);
  const session = mine ? run.session : null;
  const queue = mine ? run.queue : null;
  const sessionActive = mine && run.sessionActive;
  const stopped = mine && run.stopped;

  const sessionStatus = useMemo(() => {
    const map = new Map<string, Display>();
    if (session && sessionActive) session.items.forEach((item, i) => map.set(item.hash, displayOf(item, i, session, run.busy)));
    return map;
  }, [session, sessionActive, run.busy]);

  /** Puts commits in the Cherry-pick basket; resolves false when the user kept the current one. */
  const loadCommits = async (from: string, commits: Commit[]) => {
    const result = loadIntoBasket(basket, from, commits);
    let next: Basket;
    if (result.kind === "confirm") {
      const confirmed = await ask(t("basket.replaceBody", { current: result.current ?? "", source: from }), {
        title: t("basket.replaceTitle"),
        kind: "warning",
        okLabel: t("basket.replace"),
        cancelLabel: t("common.cancel"),
      });
      if (!confirmed) return false;
      next = result.replacement;
    } else {
      next = result.basket;
    }
    setBasket(next);
    setStartError(null);
    setTab("cherry-pick");
    return true;
  };

  const loadIntoCherryPick = async () => {
    if (source && selected.size > 0 && (await loadCommits(source, [...selected.values()]))) history.clearSelection();
  };

  const openCodeFromHistory = () => {
    setCodeList(null);
    setTab("code");
  };

  const fetchNow = async () => {
    if (fetching) return;
    setFetching(true);
    try {
      const branches = await api.fetchRepo(repo.root);
      setRepo({ ...repo, branches });
      setFetchError(null);
      setLocalReload((k) => k + 1);
    } catch (e) {
      setFetchError(fail(e));
    } finally {
      setFetching(false);
    }
  };

  const exportCommits = async (commits: Commit[], format: ExportFormat, name: string) => {
    const path = await saveDialog({
      title: t("app.exportTitle"),
      defaultPath: `${name.replace(/[\\/:*?"<>|]+/g, "-")}.${extensions[format]}`,
      filters: [{ name: format.toUpperCase(), extensions: [extensions[format]] }],
    });
    if (!path) return;
    try {
      await api.exportCommits(commits, format, path);
      notify(t("app.exported", { count: commits.length, path }));
    } catch (e) {
      notify(t("app.exportFailed", { error: fail(e) }), true);
    }
  };

  /** The Export menu: the selected commits in list order, or every commit the list shows. */
  const exportList = (format: ExportFormat, scope: ExportScope) =>
    scope === "selected"
      ? exportCommits(inListOrder([...selected.values()], visible), format, `${source ?? "history"}-selected`)
      : exportCommits(visible, format, `${source ?? "history"}-history`);
  /** Selected commits as a txt for "Add by hash", oldest first as the cherry-pick applies them. */
  const exportHashes = (commits: Commit[], from: string | null) => exportCommits(orderByDate(commits), "txt", `${from ?? "commits"}-commits`);

  const startCherryPick = async (targets: { target: string; branch: string }[]) => {
    setStartError(null);
    const error = await run.start(
      repo.root,
      basket.commits.map((c) => c.hash),
      targets,
    );
    if (error === null) setBasket(emptyBasket);
    else setStartError(error);
  };

  // Shortcuts of this repo; only the active workspace listens, so nothing runs twice.
  useEffect(() => {
    if (!active || blocked) return;
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement;
      if (e.key === "F1") {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.code === "KeyF" && e.ctrlKey && e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (searchOpen) return;
        setTab("files");
        setCodeSearchRequest((k) => k + 1);
      } else if (e.key === "/" && !typing && tab === "history") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "F5") {
        e.preventDefault();
        fetchNow();
      } else if (e.key === "d" && e.ctrlKey && tab === "history") {
        e.preventDefault();
        setShowChanges(!showChanges);
      } else if (e.key === "Enter" && e.ctrlKey && tab === "history" && selected.size > 0) {
        e.preventDefault();
        loadIntoCherryPick();
      } else if (e.key === "1" && e.altKey) {
        e.preventDefault();
        setTab("history");
      } else if (e.key === "2" && e.altKey) {
        e.preventDefault();
        setTab("cherry-pick");
      } else if (e.key === "3" && e.altKey) {
        e.preventDefault();
        setTab("code");
      } else if (e.key === "4" && e.altKey) {
        e.preventDefault();
        setTab("branches");
      } else if (e.key === "5" && e.altKey) {
        e.preventDefault();
        setTab("files");
      } else if (e.key === "6" && e.altKey) {
        e.preventDefault();
        setTab("runs");
      } else if (e.key === "Escape" && typing && e.target === searchRef.current) {
        listRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // The Cherry-pick tab badge: progress while a session lives, else the commits waiting.
  const progress = session && sessionActive ? progressOf(session) : null;
  const targetsBadge = queue && queue.entries.length > 1 && isQueueActive(queue) ? `${targetsDone(queue).done + 1}/${queue.entries.length} · ` : "";
  const tabBadge = progress ? `${targetsBadge}${progress.done}/${progress.total}` : basket.commits.length > 0 ? String(basket.commits.length) : null;

  const tabId = (name: Tab) => `${ids}tab-${name}`;
  const panelId = (name: Tab) => `${ids}panel-${name}`;
  const tabButton = (name: Tab) => ({
    role: "tab",
    id: tabId(name),
    "aria-controls": panelId(name),
    "aria-selected": tab === name,
    onClick: () => setTab(name),
  });
  const panel = (name: Tab) => ({ id: panelId(name), role: "tabpanel", "aria-labelledby": tabId(name), hidden: tab !== name });
  const ownerName = run.owner ? repoName(run.owner) || run.owner : "";

  return (
    <div className="app" hidden={!active}>
      <Toolbar
        repoRoot={repo.root}
        branch={source}
        fetching={fetching}
        visibleCount={tab === "history" ? visible.length : 0}
        selectedCount={tab === "history" ? selected.size : 0}
        onOpenRepo={onOpenRepo}
        onRevealRepo={() => api.revealFolder(repo.root).catch((e) => notify(fail(e), true))}
        onFetch={fetchNow}
        onExport={exportList}
        showChanges={tab === "history" ? showChanges : null}
        onToggleChanges={() => setShowChanges(!showChanges)}
        onSettings={onSettings}
      />
      <div className="tabs" role="tablist" aria-label={t("tabs.label")}>
        <button {...tabButton("history")} className="tab" title="Alt+1">
          <History size={15} aria-hidden="true" /> {t("tabs.history")}
        </button>
        <button {...tabButton("cherry-pick")} className={`tab${stopped ? " alert" : ""}`} title="Alt+2">
          {stopped ? <OctagonAlert size={15} aria-hidden="true" /> : <Cherry size={15} aria-hidden="true" />} {t("tabs.cherryPick")}
          {tabBadge && <span className="tab-badge mono">{tabBadge}</span>}
          {stopped && <span className="sr-only">{t("tabs.needsYou")}</span>}
        </button>
        <button {...tabButton("code")} className="tab" title="Alt+3">
          <Code size={15} aria-hidden="true" /> {t("tabs.code")}
        </button>
        <button {...tabButton("branches")} className="tab" title="Alt+4">
          <Columns3 size={15} aria-hidden="true" /> {t("tabs.branches")}
        </button>
        <button {...tabButton("files")} className="tab" title="Alt+5 · F1 · Ctrl+Shift+F">
          <FolderTree size={15} aria-hidden="true" /> {t("tabs.files")}
        </button>
        <button {...tabButton("runs")} className="tab" title="Alt+6">
          <ListChecks size={15} aria-hidden="true" /> {t("tabs.runs")}
        </button>
      </div>

      <div {...panel("history")} className={`workspace${showChanges ? "" : " no-detail"}`}>
        <main className="center">
          <BranchPane
            ref={listRef}
            view={history}
            branches={repo.branches}
            sessionStatus={sessionStatus}
            searchRef={searchRef}
            onLoad={loadIntoCherryPick}
            onExportTxt={() => exportHashes([...selected.values()], source)}
            onOpen={openCodeFromHistory}
            choiceMarks={choiceMarks}
            actions={
              <button className="btn" onClick={importChoices} disabled={!source} title={t("choices.importTitle")}>
                <FileSpreadsheet size={16} /> {t("choices.import")}
              </button>
            }
            notices={
              <>
                {fetchError && (
                  <div className="notice warn" role="status">
                    <TriangleAlert size={16} />
                    <span className="grow">{t("app.fetchFailed", { error: fetchError })}</span>
                    <button className="btn ghost" onClick={fetchNow}>
                      {t("common.retry")}
                    </button>
                  </div>
                )}
                {outsideList.length > 0 && (
                  <div className="notice warn" role="status">
                    <Info size={16} />
                    <span className="grow">{t("choices.outside", { count: outsideList.length })}</span>
                    <button className="btn ghost" onClick={() => history.changeFilters({ hash: outsideList.join(" ") })}>
                      {t("choices.showThem")}
                    </button>
                  </div>
                )}
              </>
            }
          />
        </main>
        <aside className="detail" aria-label={t("detail.label")} hidden={!showChanges}>
          <CommitDetail commit={activeCommit} stat={detail?.stat ?? null} diff={detail?.diff ?? null} loading={detailLoading} error={detailError} onViewCode={openCodeFromHistory} />
        </aside>
      </div>

      <div {...panel("cherry-pick")} className="cp-panel">
        {queue && (session || isQueueActive(queue)) && <QueueStrip queue={queue} stopped={!!session && !run.busy} />}
        {session ? (
          <SessionPanel
            session={session}
            busy={run.busy}
            error={run.error}
            editorCommand={settings.editorCommand}
            onOpenEditor={(paths) => api.openInEditor(session.worktree, paths).catch((e) => run.setError(fail(e)))}
            onOpenConflict={(path) => api.openConflict(path).catch((e) => run.setError(fail(e)))}
            onContinue={() => run.runSession(api.continueCherryPick)}
            onSkip={() => run.runSession(api.skipCommit)}
            onRetryPush={() => run.runSession(api.retryPush)}
            onRemove={(hash) => run.runSession(() => api.removePendingCommits([hash]))}
            onAbort={run.abort}
            onDismiss={run.dismiss}
            onCopy={(text) => navigator.clipboard.writeText(text).then(() => notify(t("app.copied")))}
          />
        ) : queue && isQueueActive(queue) ? (
          <div className="placeholder">
            <h2>{run.busy ? t("queue.applying") : t("queue.paused")}</h2>
            {run.error && <p className="error-text">{run.error}</p>}
            {!run.busy && (
              <button className="btn primary" onClick={run.resumeQueue}>
                {t("queue.resume")}
              </button>
            )}
          </div>
        ) : queue ? (
          <QueueSummary queue={queue} onDone={run.dismissQueue} onCopy={(text) => navigator.clipboard.writeText(text).then(() => notify(t("queue.copied")))} />
        ) : run.owner && !mine && (run.session || run.queue) ? (
          <div className="placeholder">
            <Cherry size={28} />
            <h2>{run.live ? t("repoTabs.otherRunning", { name: ownerName }) : t("repoTabs.otherDone", { name: ownerName })}</h2>
            <p title={run.owner}>{t("repoTabs.otherBody")}</p>
            <button className="btn primary" onClick={() => run.owner && onSwitchRepo(run.owner)}>
              <ArrowRightLeft size={16} /> {t("repoTabs.goTo", { name: ownerName })}
            </button>
          </div>
        ) : (
          <CherryPickSetup
            repoRoot={repo.root}
            branches={repo.branches}
            basket={basket}
            defaultTarget={filters.target}
            template={settings.branchTemplate}
            ticketPattern={settings.ticketPattern}
            busy={run.busy}
            error={startError}
            onAdd={(commits) => {
              const { basket: next, repeated } = addToBasket(basket, commits);
              setBasket(next);
              return repeated;
            }}
            onRemove={(hashes) => setBasket((b) => ({ ...b, commits: b.commits.filter((c) => !hashes.includes(c.hash)) }))}
            onExportTxt={() => exportHashes(basket.commits, basket.source)}
            onStart={startCherryPick}
          />
        )}
      </div>
      <div {...panel("code")} className="code-panel">
        {codeList ? (
          <CodeViewer
            repoRoot={repo.root}
            commit={codeList.commits[codeList.index] ?? null}
            active={active && tab === "code"}
            hasPrev={codeList.index > 0}
            hasNext={codeList.index < codeList.commits.length - 1}
            onPrev={() => setCodeList({ ...codeList, index: Math.max(0, codeList.index - 1) })}
            onNext={() => setCodeList({ ...codeList, index: Math.min(codeList.commits.length - 1, codeList.index + 1) })}
            notify={notify}
            ignoreCr={settings.ignoreCrAtEol}
          />
        ) : (
          <CodeViewer
            repoRoot={repo.root}
            commit={activeCommit}
            active={active && tab === "code"}
            hasPrev={safeIndex > 0}
            hasNext={safeIndex < visible.length - 1}
            onPrev={() => history.setActiveIndex(Math.max(0, safeIndex - 1))}
            onNext={() => history.setActiveIndex(Math.min(visible.length - 1, safeIndex + 1))}
            notify={notify}
            ignoreCr={settings.ignoreCrAtEol}
          />
        )}
      </div>
      <div {...panel("branches")} className="branches-panel">
        <div className="branches-bar">
          <span className="muted">{t("branches.intro")}</span>
          <div className="spacer" />
          <button
            className="btn"
            disabled={columns.length >= MAX_COLUMNS}
            title={columns.length >= MAX_COLUMNS ? t("branches.maximum", { count: MAX_COLUMNS }) : undefined}
            onClick={() => setColumns((all) => [...all, { id: nextColumnId++, initial: columnBranch(repo.branches, all.map((c) => c.initial ?? "")) }])}
          >
            <Plus size={16} /> {t("branches.add")}
          </button>
        </div>
        <div className="branch-cols" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
          {columns.map((col, i) => (
            <BranchColumn
              key={col.id}
              repoRoot={repo.root}
              branches={repo.branches}
              initial={col.initial}
              number={i + 1}
              ticketPattern={settings.ticketPattern}
              reloadKey={reloadKey}
              sessionStatus={sessionStatus}
              canRemove={columns.length > MIN_COLUMNS}
              onRemove={() => setColumns((all) => all.filter((c) => c.id !== col.id))}
              onLoad={loadCommits}
              onExportTxt={(from, commits) => exportHashes(commits, from)}
              onOpen={(commits, index) => {
                setCodeList({ commits, index });
                setTab("code");
              }}
            />
          ))}
        </div>
      </div>
      <div {...panel("files")} className="code-panel">
        <FilesTab
          repoRoot={repo.root}
          branches={repo.branches}
          rev={explorerRev}
          onRev={(rev) => {
            setExplorerRev(rev);
            setExplorerPath(null);
          }}
          files={files}
          filesLoading={filesLoading}
          filesError={filesError}
          path={explorerPath}
          onPath={setExplorerPath}
          ticketPattern={settings.ticketPattern}
          active={active && tab === "files"}
          onOpenCommit={openCommitByHash}
          notify={notify}
          searchRequest={codeSearchRequest}
        />
      </div>
      <div {...panel("runs")} className="branches-panel">
        <RunHistory active={active && tab === "runs"} refreshKey={run.runsKey} repo={repo.root} notify={notify} />
      </div>
      <ImportChoicesDialog
        file={active ? choiceFile : null}
        repoRoot={repo.root}
        ticketPattern={settings.ticketPattern}
        selected={selectedHashes}
        onApply={applyChoices}
        onClose={() => setChoiceFile(null)}
      />
      <FileSearch
        open={searchOpen && active}
        files={files}
        branch={explorerRev}
        onClose={() => setSearchOpen(false)}
        onPick={(path) => {
          setSearchOpen(false);
          setExplorerPath(path);
          setTab("files");
        }}
      />
    </div>
  );
}

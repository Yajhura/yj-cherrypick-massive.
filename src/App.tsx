import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ask, open as openDialog } from "@tauri-apps/plugin-dialog";
import { CircleCheck, TriangleAlert } from "lucide-react";
import { api, errorMessage, isSessionFinished, OpenedRepo, Queue, QueueState, Session, Settings } from "./api";
import { isQueueActive, polledSession } from "./basket";
import { RepoWorkspace, RunControl, Tab } from "./components/RepoWorkspace";
import { RepoTabs } from "./components/RepoTabs";
import { SettingsDialog } from "./components/SettingsDialog";
import { StartScreen } from "./components/StartScreen";
import { notifyInBackground } from "./notify";
import { addOrActivate, closeTab, cycleTab, findTab, restoreOrder, samePath, startActive } from "./repoTabs";
import { repoName } from "./runHistoryModel";
import { I18nProvider, resolveLang, translate, translateError, useI18n } from "./i18n";

/** How often the saved session is read while the engine applies commits. */
const PROGRESS_POLL_MS = 600;

const defaultSettings: Settings = {
  recentRepos: [],
  ticketPattern: "[A-Z]+-\\d+",
  branchTemplate: "cherry-pick/{target}/{date}-{time}",
  editorCommand: "code",
  language: "auto",
  explorerBranch: "origin/develop",
  ignoreCrAtEol: true,
  openRepos: [],
  activeRepo: null,
};

/** An open repository tab and the app tab it shows first. */
interface RepoTab {
  repo: OpenedRepo;
  initialTab: Tab;
}

export default function App() {
  const [settings, setSettings] = useState<Settings>(defaultSettings);
  return (
    <I18nProvider setting={settings.language}>
      <Main settings={settings} setSettings={setSettings} />
    </I18nProvider>
  );
}

function Main({ settings, setSettings }: { settings: Settings; setSettings: (s: Settings | ((s: Settings) => Settings)) => void }) {
  const { t, te } = useI18n();
  // Backend messages are translated; git's own output inside them stays as git printed it.
  const fail = (e: unknown) => te(errorMessage(e));
  const [tabs, setTabs] = useState<RepoTab[]>([]);
  const [activeRoot, setActiveRoot] = useState<string | null>(null);
  // Until the saved tabs are reopened, the saved list must not be overwritten.
  const [restored, setRestored] = useState(false);
  const [openBusy, setOpenBusy] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>("history");
  const [session, setSession] = useState<Session | null>(null);
  // The targets of the current run; every start goes through a queue, even with one target.
  const [queue, setQueue] = useState<Queue | null>(null);
  const [sessionLoadError, setSessionLoadError] = useState<string | null>(null);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [runReload, setRunReload] = useState(0);
  const [dialog, setDialog] = useState<"settings" | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);

  const roots = useMemo(() => tabs.map((tab) => tab.repo.root), [tabs]);
  const tabsRef = useRef({ roots, active: activeRoot });
  tabsRef.current = { roots, active: activeRoot };

  const notify = useCallback((text: string, error = false) => setToast({ text, error }), []);
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(id);
  }, [toast]);

  // The single session/queue of the app and the repo it belongs to.
  const owner = queue?.repo ?? session?.repo ?? null;
  const sessionActive = session !== null && !isSessionFinished(session);
  const live = sessionActive || isQueueActive(queue);
  const stopped = session?.state.kind === "conflict" || session?.state.kind === "failed";

  /** Adds a tab built from an opened repo, or activates the tab it already has. */
  const showRepo = (opened: OpenedRepo, initialTab: Tab) => {
    setTabs((prev) => (findTab(prev.map((tab) => tab.repo.root), opened.root) >= 0 ? prev : [...prev, { repo: opened, initialTab }]));
    setActiveRoot(addOrActivate(tabsRef.current, opened.root).active);
  };

  /** Opens a repository in a new tab; one already open is only activated. */
  const openRepo = async (path: string) => {
    const open = findTab(tabsRef.current.roots, path);
    if (open >= 0) return setActiveRoot(tabsRef.current.roots[open]);
    setOpenBusy(true);
    setOpenError(null);
    try {
      const opened = await api.openRepo(path);
      showRepo(opened, samePath(opened.root, owner) ? "cherry-pick" : "history");
      const saved = await api.getSettings().catch(() => null);
      if (saved) setSettings((s) => ({ ...s, recentRepos: saved.recentRepos }));
    } catch (e) {
      if (tabsRef.current.roots.length === 0) setOpenError(fail(e));
      else notify(fail(e), true);
    } finally {
      setOpenBusy(false);
    }
  };

  // Restore settings, the session left from a previous run and the open tabs.
  useEffect(() => {
    const restore = async () => {
      const saved = await api.getSettings().catch(() => null);
      if (saved) setSettings(saved);
      const lang = resolveLang(saved?.language ?? "auto", navigator.language);
      let runRepo: string | null = null;
      try {
        const q = await api.currentQueue();
        if (q) {
          setQueue(q.queue);
          setSession(q.session);
          runRepo = q.queue.repo;
        } else {
          const s = await api.currentSession();
          if (s && !isSessionFinished(s)) {
            setSession(s);
            runRepo = s.repo;
          }
        }
      } catch (e) {
        setSessionLoadError(translateError(lang, errorMessage(e)));
      }
      const order = restoreOrder(saved?.openRepos ?? [], runRepo);
      if (order.length > 0) setOpenBusy(true);
      // One at a time: each open also writes the recent list to the settings file.
      const opened: RepoTab[] = [];
      const failures: string[] = [];
      for (const path of order) {
        try {
          const repo = await api.openRepo(path);
          if (findTab(opened.map((tab) => tab.repo.root), repo.root) < 0) {
            opened.push({ repo, initialTab: samePath(repo.root, runRepo) ? "cherry-pick" : "history" });
          }
        } catch (e) {
          failures.push(translate(lang, "repoTabs.reopenFailed", { name: repoName(path) || path, error: translateError(lang, errorMessage(e)) }));
        }
      }
      setTabs(opened);
      setActiveRoot(startActive(opened.map((tab) => tab.repo.root), [runRepo, saved?.activeRepo ?? null]));
      if (failures.length > 0) setToast({ text: failures.join(" · "), error: true });
      if (order.length > 0) {
        const fresh = await api.getSettings().catch(() => null);
        if (fresh) setSettings((s) => ({ ...s, recentRepos: fresh.recentRepos }));
      }
      setOpenBusy(false);
      setRestored(true);
    };
    restore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Remember the open tabs and the active one for the next start.
  const rootsKey = roots.join("\n");
  useEffect(() => {
    if (!restored) return;
    api.setOpenRepos(roots, activeRoot).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restored, rootsKey, activeRoot]);

  const closeRepo = async (root: string) => {
    if (live && samePath(owner, root)) {
      const confirmed = await ask(t("repoTabs.closeRunningBody", { name: repoName(root) || root }), {
        title: t("repoTabs.closeRunningTitle"),
        kind: "warning",
        okLabel: t("repoTabs.closeTab"),
        cancelLabel: t("common.cancel"),
      });
      if (!confirmed) return;
    }
    const next = closeTab(tabsRef.current, root);
    setTabs((prev) => prev.filter((tab) => !samePath(tab.repo.root, root)));
    setActiveRoot(next.active);
  };

  // While the engine applies commits, follow its saved progress.
  useEffect(() => {
    if (!sessionBusy) return;
    // Answers that arrive after the command finished are dropped: its result is newer.
    let halted = false;
    const id = window.setInterval(() => {
      api
        .currentQueue()
        .then(async (q) => {
          if (halted) return;
          if (q) {
            setQueue(q.queue);
            setSession(polledSession(q.session));
            return;
          }
          const polled = polledSession(await api.currentSession());
          if (!halted && polled) setSession(polled);
        })
        .catch(() => undefined);
    }, PROGRESS_POLL_MS);
    return () => {
      halted = true;
      window.clearInterval(id);
    };
  }, [sessionBusy]);

  // A stop or the end of the run needs the user: tell them, also when the app is behind.
  const stopKey = session && stopped ? `${session.branch}:${session.current}` : undefined;
  useEffect(() => {
    if (!stopKey || !session) return;
    const hash = session.items[session.current]?.hash.slice(0, 8) ?? "";
    const title = session.state.kind === "conflict" ? t("notify.conflictTitle") : t("notify.failedTitle");
    const files = session.state.kind === "conflict" ? session.state.files.length : 0;
    notifyInBackground(title, t("notify.stopBody", { hash, count: files }));
    const seen = samePath(activeRoot, owner) && activeTab === "cherry-pick";
    if (!seen) notify(`${title}: ${hash}`, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopKey]);
  const queueDone = queue !== null && !isQueueActive(queue);
  const doneKey = queueDone ? queue.entries.map((e) => `${e.branch}:${e.outcome}`).join(",") : session?.state.kind === "completed" ? session.branch : undefined;
  useEffect(() => {
    if (!doneKey) return;
    const pushed = queue ? queue.entries.filter((e) => e.outcome === "pushed").length : 1;
    notifyInBackground(t("notify.doneTitle"), queue ? t("queue.notifyBody", { pushed, total: queue.entries.length }) : doneKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doneKey]);
  // Changes whenever a run (or a queue target) ends, so the Runs tab reloads its list.
  const runsKey = `${session ? `${session.branch}:${session.state.kind}` : ""}|${queue ? queue.entries.map((e) => e.outcome).join(",") : ""}`;

  const browse = async () => {
    const path = await openDialog({ directory: true, title: t("app.openTitle") });
    if (typeof path === "string") openRepo(path);
  };

  const applyQueue = (state: QueueState) => {
    setQueue(state.queue);
    setSession(state.session);
  };

  const startQueue = async (repo: string, hashes: string[], targets: { target: string; branch: string }[]) => {
    setSessionBusy(true);
    setSessionError(null);
    try {
      applyQueue(await api.startQueue({ repo, hashes, targets }));
      return null;
    } catch (e) {
      // A failure before the queue was saved leaves nothing; a later one is shown with the queue.
      const saved = await api.currentQueue().catch(() => null);
      if (saved && isQueueActive(saved.queue)) {
        applyQueue(saved);
        setSessionError(fail(e));
        return null;
      }
      return fail(e);
    } finally {
      setSessionBusy(false);
    }
  };

  /** After the running target ends (pushed, nothing to push or aborted), the queue moves on. */
  const advance = async () => applyQueue(await api.advanceQueue());

  const runSession = async (action: () => Promise<Session>) => {
    setSessionBusy(true);
    setSessionError(null);
    try {
      const s = await action();
      if (queue && isSessionFinished(s)) await advance();
      else setSession(s);
    } catch (e) {
      setSessionError(fail(e));
    } finally {
      setSessionBusy(false);
    }
  };

  /** A queue left between targets (the app was closed) continues with its next target. */
  const resumeQueue = async () => {
    setSessionBusy(true);
    setSessionError(null);
    try {
      await advance();
    } catch (e) {
      setSessionError(fail(e));
    } finally {
      setSessionBusy(false);
    }
  };

  const dismissQueue = async () => {
    try {
      await api.dismissQueue();
      setQueue(null);
      setSession(null);
      setSessionError(null);
      setRunReload((k) => k + 1);
    } catch (e) {
      setSessionError(fail(e));
    }
  };

  const abort = async () => {
    if (!session) return;
    const rest = queue ? queue.entries.filter((e) => e.outcome === "pending").length : 0;
    const body = t("app.abortBody", { branch: session.branch }) + (rest > 0 ? ` ${t("queue.abortNote", { count: rest })}` : "");
    const confirmed = await ask(body, {
      title: t("app.abortTitle"),
      kind: "warning",
      okLabel: t("common.abort"),
      cancelLabel: t("app.abortKeep"),
    });
    if (!confirmed) return;
    setSessionBusy(true);
    try {
      const s = await api.abortCherryPick();
      setSession(null);
      if (queue) await advance();
      notify(s.warnings.length ? t("app.abortedWarnings", { warnings: s.warnings.map(te).join("; ") }) : t("app.aborted"));
    } catch (e) {
      setSessionError(fail(e));
    } finally {
      setSessionBusy(false);
    }
  };

  const dismiss = async () => {
    try {
      await api.dismissSession();
      setSession(null);
      setSessionLoadError(null);
      setSessionError(null);
      setRunReload((k) => k + 1);
    } catch (e) {
      setSessionError(fail(e));
    }
  };

  const run: RunControl = {
    session,
    queue,
    owner,
    live,
    sessionActive,
    stopped,
    busy: sessionBusy,
    error: sessionError,
    reloadKey: runReload,
    runsKey,
    start: startQueue,
    runSession,
    resumeQueue,
    dismissQueue,
    abort,
    dismiss,
    setError: setSessionError,
  };

  const saveSettings = async (next: Settings, identity: { name: string; email: string } | null) => {
    try {
      // The git identity belongs to the repository on screen.
      if (identity && activeRoot) await api.setGitIdentity(activeRoot, identity.name, identity.email);
      // The dialog does not edit the tabs: keep the ones open now.
      const merged = { ...next, openRepos: roots, activeRepo: activeRoot };
      await api.saveSettings(merged);
      setSettings(merged);
      setDialog(null);
      setDialogError(null);
    } catch (e) {
      setDialogError(fail(e));
    }
  };

  const openSettings = useCallback(() => {
    setDialogError(null);
    setDialog("settings");
  }, []);

  // Shell shortcuts; each workspace handles its own while it is the active one.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Any open modal (Settings, a workspace's conflict viewer) keeps the current tab.
      if (dialog || document.querySelector("dialog[open]")) return;
      if (e.key === "o" && e.ctrlKey) {
        e.preventDefault();
        browse();
      } else if (e.key === "Tab" && e.ctrlKey) {
        e.preventDefault();
        const next = cycleTab(tabsRef.current, e.shiftKey ? -1 : 1);
        if (next) setActiveRoot(next);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const toastEl = toast && (
    <div className="toast" role="status">
      {toast.error ? <TriangleAlert size={16} /> : <CircleCheck size={16} />} {toast.text}
    </div>
  );

  const sessionNotice = sessionLoadError && (
    <div className="notice error" role="alert">
      <TriangleAlert size={16} />
      <span className="grow">{t("app.sessionUnreadable", { error: sessionLoadError })}</span>
      <button className="btn" onClick={dismiss}>
        {t("app.discardSession")}
      </button>
    </div>
  );

  if (tabs.length === 0) {
    return (
      <>
        {sessionNotice}
        <StartScreen recents={settings.recentRepos} busy={openBusy} error={openError} onBrowse={browse} onOpen={openRepo} />
        {toastEl}
      </>
    );
  }

  return (
    <div className="shell">
      {sessionNotice}
      <RepoTabs
        roots={roots}
        active={activeRoot}
        recents={settings.recentRepos}
        runRepo={owner}
        runActive={live}
        runStopped={stopped}
        opening={openBusy}
        onSelect={setActiveRoot}
        onClose={closeRepo}
        onOpenRecent={openRepo}
        onBrowse={browse}
      />
      {tabs.map((tab) => (
        <RepoWorkspace
          key={tab.repo.root}
          repo={tab.repo}
          initialTab={tab.initialTab}
          active={samePath(tab.repo.root, activeRoot)}
          blocked={dialog !== null}
          settings={settings}
          run={run}
          notify={notify}
          onOpenRepo={browse}
          onSettings={openSettings}
          onSwitchRepo={openRepo}
          onTab={setActiveTab}
        />
      ))}
      <SettingsDialog open={dialog === "settings"} settings={settings} repoRoot={activeRoot} error={dialogError} onCancel={() => setDialog(null)} onSave={saveSettings} />
      {toastEl}
    </div>
  );
}

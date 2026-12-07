import { invoke } from "@tauri-apps/api/core";
import type { ChoiceSheet } from "./choicesModel";

export interface Branch {
  name: string;
  isRemote: boolean;
}

export interface OpenedRepo {
  root: string;
  branches: Branch[];
  fetchError: string | null;
}

export interface Settings {
  recentRepos: string[];
  ticketPattern: string;
  branchTemplate: string;
  editorCommand: string;
  /** `auto` follows the OS language; otherwise `en` or `es`. */
  language: string;
  /** Branch the Files tab opens on. */
  explorerBranch: string;
  /** Diffs hide changes made only of a CR at the end of a line (CRLF/LF). */
  ignoreCrAtEol: boolean;
  /** Repository tabs left open, in tab order; reopened on startup. */
  openRepos: string[];
  /** The tab that was active, one of `openRepos`. */
  activeRepo: string | null;
}

export interface Commit {
  hash: string;
  shortHash: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  date: string;
  subject: string;
  body: string;
  tickets: string[];
  isMerge: boolean;
  alreadyInTarget: boolean;
}

export interface Author {
  name: string;
  email: string;
  commits: number;
}

export interface CommitQuery {
  source: string;
  target?: string;
  author?: string;
  /** Author emails; empty means any author. */
  authors?: string[];
  since?: string;
  until?: string;
  text?: string;
  ticket?: string;
  /** Hash prefixes separated by spaces, commas or semicolons (case-insensitive). */
  hash?: string;
  ticketPattern: string;
  limit?: number;
}

export interface CommitList {
  commits: Commit[];
  truncated: boolean;
}

export interface FileStat {
  path: string;
  additions: number | null;
  deletions: number | null;
  /** Only line endings changed; set when CR at end of line is ignored. */
  eolOnly: boolean;
}

export interface FileChange {
  path: string;
  /** Previous path of a renamed or copied file. */
  oldPath: string | null;
  status: "added" | "modified" | "deleted" | "renamed" | "copied" | "typechange";
  /** null for binary files. */
  additions: number | null;
  deletions: number | null;
  /** Only line endings changed; set when CR at end of line is ignored. */
  eolOnly: boolean;
}

export interface FileVersions {
  old: string | null;
  new: string | null;
  binary: boolean;
  tooLarge: boolean;
}

export interface CommitDiff {
  patch: string;
  truncated: boolean;
}

export type PickStatus = "pending" | "applied" | "empty" | "skipped";

export interface PickItem {
  hash: string;
  subject: string;
  /** Empty in sessions saved before these fields existed. */
  author: string;
  date: string;
  status: PickStatus;
  newHash: string | null;
}

export type SessionState =
  | { kind: "running" }
  | { kind: "conflict"; files: string[] }
  | { kind: "failed"; message: string }
  | { kind: "completed"; pushed: boolean; pushError: string | null; nothingApplied: boolean }
  | { kind: "aborted" };

export interface Session {
  repo: string;
  target: string;
  branch: string;
  worktree: string;
  items: PickItem[];
  current: number;
  state: SessionState;
  warnings: string[];
}

export interface Lookup {
  commits: Commit[];
  unknown: string[];
  merges: string[];
}

export interface ConflictStatus {
  resolved: boolean;
  unresolved: string[];
}

/** A conflicted file of the paused session: target side, picked commit and current file. */
export interface ConflictFile {
  path: string;
  target: string | null;
  incoming: string | null;
  working: string | null;
  binary: boolean;
  tooLarge: boolean;
  /** 1-based line of the first `<<<<<<<` marker. */
  firstConflictLine: number | null;
  targetLabel: string;
  incomingLabel: string;
  /** Text file with a base, whose target and commit sides use different line endings. */
  eolMismatch: boolean;
}

export type Outcome = "pending" | "running" | "pushed" | "nothingApplied" | "aborted" | "failed";

export interface QueueEntry {
  target: string;
  branch: string;
  outcome: Outcome;
  applied: number;
  empty: number;
  skipped: number;
  error: string | null;
}

export interface Queue {
  repo: string;
  hashes: string[];
  entries: QueueEntry[];
}

export interface QueueState {
  queue: Queue;
  /** The session of the target waiting on the user, if any. */
  session: Session | null;
}

export type RunOutcome = "pushed" | "nothingToPush" | "pushFailed" | "aborted";

export interface RunCommit {
  hash: string;
  subject: string;
  author: string;
  status: PickStatus;
  newHash: string | null;
}

/** A finished cherry-pick run (one session or one queue target). */
export interface RunRecord {
  id: string;
  /** RFC 3339 local time. */
  finishedAt: string;
  repo: string;
  target: string;
  branch: string;
  outcome: RunOutcome;
  pushError: string | null;
  commits: RunCommit[];
}

export interface GitIdentity {
  name: string;
  email: string;
  /** Where git reads the name from; "none" means commits will fail. */
  scope: "local" | "global" | "system" | "none";
}

export interface FileContent {
  /** null for binary or too large files. */
  content: string | null;
  binary: boolean;
  tooLarge: boolean;
}

export interface BlameCommit {
  author: string;
  date: string;
  subject: string;
}

export interface Blame {
  /** The commit hash of each line, in line order. */
  lines: string[];
  commits: Record<string, BlameCommit>;
}

export interface CodeSearchOptions {
  matchCase: boolean;
  wholeWord: boolean;
  /** False: the query is a fixed string. */
  regex: boolean;
  /** Comma-separated path globs, e.g. `*.cs, src/**`; empty searches every file. */
  include: string;
}

/** One matching line. Offsets are UTF-16 code units, i.e. JavaScript string indices. */
export interface CodeMatch {
  path: string;
  /** 1-based. */
  line: number;
  /** 1-based column of the first match. */
  column: number;
  /** `[start, end)` of every match, relative to the whole line. */
  ranges: [number, number][];
  /** The line, cut to about 500 characters around the first match when longer. */
  text: string;
  /** Where `text` starts in the line. */
  textOffset: number;
  /** The line goes on after `text`. */
  cutEnd: boolean;
}

export interface CodeSearchResult {
  matches: CodeMatch[];
  truncated: boolean;
  totalFiles: number;
}

export type ExportFormat = "csv" | "markdown" | "xlsx" | "txt";

/** Errors from Rust arrive as plain strings; normalize anything else. */
export function errorMessage(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return String(e);
}

export function isSessionFinished(s: Session): boolean {
  return s.state.kind === "aborted" || (s.state.kind === "completed" && s.state.pushError === null);
}

export const api = {
  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<void>("save_settings", { settings }),
  setOpenRepos: (repos: string[], active: string | null) => invoke<void>("set_open_repos", { repos, active }),
  openRepo: (path: string) => invoke<OpenedRepo>("open_repo", { path }),
  fetchRepo: (repo: string) => invoke<Branch[]>("fetch_repo", { repo }),
  listCommits: (repo: string, query: CommitQuery) => invoke<CommitList>("list_commits", { repo, query }),
  listAuthors: (repo: string, source: string) => invoke<Author[]>("list_authors", { repo, source }),
  commitStat: (repo: string, hash: string, ignoreCr: boolean) => invoke<FileStat[]>("commit_stat", { repo, hash, ignoreCr }),
  commitDiff: (repo: string, hash: string, ignoreCr: boolean) => invoke<CommitDiff>("commit_diff", { repo, hash, ignoreCr }),
  commitFiles: (repo: string, hash: string, ignoreCr: boolean) => invoke<FileChange[]>("commit_files", { repo, hash, ignoreCr }),
  commitPatch: (repo: string, hash: string, ignoreWhitespace: boolean, ignoreCr: boolean) =>
    invoke<CommitDiff>("commit_patch", { repo, hash, ignoreWhitespace, ignoreCr }),
  fileDiff: (repo: string, hash: string, path: string, oldPath: string | null, ignoreWhitespace: boolean, ignoreCr: boolean) =>
    invoke<CommitDiff>("file_diff", { repo, hash, path, oldPath, ignoreWhitespace, ignoreCr }),
  fileVersions: (repo: string, hash: string, path: string, oldPath: string | null) =>
    invoke<FileVersions>("file_versions", { repo, hash, path, oldPath }),
  renderBranchName: (template: string, target: string, tickets: string[]) =>
    invoke<string>("render_branch_name", { template, target, tickets }),
  lookupCommits: (repo: string, text: string, ticketPattern: string) =>
    invoke<Lookup>("lookup_commits", { repo, text, ticketPattern }),
  commitsInTarget: (repo: string, hashes: string[], target: string) =>
    invoke<string[]>("commits_in_target", { repo, hashes, target }),
  existingBranches: (repo: string, branches: string[]) => invoke<string[]>("existing_branches", { repo, branches }),
  currentSession: () => invoke<Session | null>("current_session"),
  startQueue: (request: { repo: string; hashes: string[]; targets: { target: string; branch: string }[] }) =>
    invoke<QueueState>("start_queue", { request }),
  advanceQueue: () => invoke<QueueState>("advance_queue"),
  currentQueue: () => invoke<QueueState | null>("current_queue"),
  dismissQueue: () => invoke<void>("dismiss_queue"),
  listRuns: () => invoke<RunRecord[]>("list_runs"),
  removeRun: (id: string) => invoke<void>("remove_run", { id }),
  removePendingCommits: (hashes: string[]) => invoke<Session>("remove_pending_commits", { hashes }),
  conflictStatus: () => invoke<ConflictStatus>("conflict_status"),
  conflictFile: (path: string) => invoke<ConflictFile>("conflict_file", { path }),
  /** Unified patch of the whole target side vs the whole commit, with every line as context. */
  conflictCompare: (path: string) => invoke<string>("conflict_compare", { path }),
  openConflict: (path: string) => invoke<void>("open_conflict", { path }),
  /** Re-merges a conflicted file with both sides in the target's line endings. */
  resolveLineEndings: (path: string) => invoke<ConflictFile>("resolve_line_endings", { path }),
  startCherryPick: (request: { repo: string; target: string; branch: string; hashes: string[] }) =>
    invoke<Session>("start_cherry_pick", { request }),
  continueCherryPick: () => invoke<Session>("continue_cherry_pick"),
  skipCommit: () => invoke<Session>("skip_commit"),
  retryPush: () => invoke<Session>("retry_push"),
  abortCherryPick: () => invoke<Session>("abort_cherry_pick"),
  dismissSession: () => invoke<void>("dismiss_session"),
  openInEditor: (path: string, files: string[] = []) => invoke<void>("open_in_editor", { path, files }),
  revealFolder: (path: string) => invoke<void>("reveal_folder", { path }),
  gitIdentity: (repo: string) => invoke<GitIdentity>("git_identity", { repo }),
  setGitIdentity: (repo: string, name: string, email: string) => invoke<void>("set_git_identity", { repo, name, email }),
  importHashes: (repo: string, path: string, ticketPattern: string) => invoke<Lookup>("import_hashes", { repo, path, ticketPattern }),
  listFiles: (repo: string, rev: string) => invoke<string[]>("list_files", { repo, rev }),
  readFile: (repo: string, rev: string, path: string) => invoke<FileContent>("read_file", { repo, rev, path }),
  blameFile: (repo: string, rev: string, path: string) => invoke<Blame>("blame_file", { repo, rev, path }),
  fileLog: (repo: string, rev: string, path: string, ticketPattern: string) => invoke<Commit[]>("file_log", { repo, rev, path, ticketPattern }),
  searchCode: (repo: string, rev: string, query: string, options: CodeSearchOptions) =>
    invoke<CodeSearchResult>("search_code", { repo, rev, query, options }),
  exportCommits: (commits: Commit[], format: ExportFormat, path: string) =>
    invoke<void>("export_commits", { commits, format, path }),
  /** First worksheet of a teammate's xlsx (or a csv) as text, for "Import choices". */
  readChoices: (path: string) => invoke<ChoiceSheet>("read_choices", { path }),
};

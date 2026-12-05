import type { RunRecord } from "./api";

/** The repository folder name of a Windows or POSIX path. */
export function repoName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

/** Runs of one repository (`null` = all), keeping their order (newest first). */
export function filterByRepo(runs: RunRecord[], repo: string | null): RunRecord[] {
  return repo === null ? runs : runs.filter((r) => r.repo === repo);
}

/** Each repository that has runs, once, sorted by its display name. */
export function repoOptions(runs: RunRecord[]): string[] {
  const unique = [...new Set(runs.map((r) => r.repo))];
  return unique.sort((a, b) => repoName(a).localeCompare(repoName(b), undefined, { sensitivity: "base" }) || a.localeCompare(b));
}

/** The filter to start with: the open repository when it has runs, else all. */
export function defaultRepoFilter(runs: RunRecord[], openRepo: string | null): string | null {
  return openRepo !== null && runs.some((r) => r.repo === openRepo) ? openRepo : null;
}

export function runCounts(run: RunRecord): { applied: number; empty: number; skipped: number } {
  const count = (status: string) => run.commits.filter((c) => c.status === status).length;
  return { applied: count("applied"), empty: count("empty"), skipped: count("skipped") };
}

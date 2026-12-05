import type { RunRecord } from "./api";
import { samePath } from "./repoTabs.ts";

/** The repository folder name of a Windows or POSIX path. */
export function repoName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

/** The runs of one repository (same path in any spelling), keeping their order (newest first). */
export function runsOfRepo(runs: RunRecord[], repo: string): RunRecord[] {
  return runs.filter((r) => samePath(r.repo, repo));
}

export function runCounts(run: RunRecord): { applied: number; empty: number; skipped: number } {
  const count = (status: string) => run.commits.filter((c) => c.status === status).length;
  return { applied: count("applied"), empty: count("empty"), skipped: count("skipped") };
}

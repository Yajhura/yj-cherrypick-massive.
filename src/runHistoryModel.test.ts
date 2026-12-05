import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultRepoFilter, filterByRepo, repoName, repoOptions, runCounts } from "./runHistoryModel.ts";
import type { RunRecord } from "./api.ts";

function run(id: string, repo: string, statuses: RunRecord["commits"][number]["status"][] = []): RunRecord {
  return {
    id,
    finishedAt: "2026-10-28T10:00:00+00:00",
    repo,
    target: "origin/release",
    branch: `cp/${id}`,
    outcome: "pushed",
    pushError: null,
    commits: statuses.map((status, i) => ({ hash: `h${i}`, subject: `s${i}`, author: "Ana", status, newHash: null })),
  };
}

const runs = [run("r3", "C:\\work\\api"), run("r2", "/home/me/web/"), run("r1", "C:\\work\\api")];

test("repoName is the last folder of a Windows or POSIX path", () => {
  assert.equal(repoName("C:\\work\\api"), "api");
  assert.equal(repoName("/home/me/web/"), "web");
  assert.equal(repoName("C:/work/api"), "api");
  assert.equal(repoName("repo"), "repo");
  assert.equal(repoName(""), "");
});

test("filterByRepo keeps every run for null and only that repo otherwise, in order", () => {
  assert.deepEqual(filterByRepo(runs, null).map((r) => r.id), ["r3", "r2", "r1"]);
  assert.deepEqual(filterByRepo(runs, "C:\\work\\api").map((r) => r.id), ["r3", "r1"]);
  assert.deepEqual(filterByRepo(runs, "/elsewhere"), []);
});

test("repoOptions lists each repo once, sorted by display name", () => {
  assert.deepEqual(repoOptions(runs), ["C:\\work\\api", "/home/me/web/"]);
  assert.deepEqual(repoOptions([]), []);
});

test("defaultRepoFilter picks the open repo only when it has runs", () => {
  assert.equal(defaultRepoFilter(runs, "C:\\work\\api"), "C:\\work\\api");
  assert.equal(defaultRepoFilter(runs, "C:\\other"), null);
  assert.equal(defaultRepoFilter(runs, null), null);
});

test("runCounts counts applied, empty and skipped commits", () => {
  assert.deepEqual(runCounts(run("r", "x", ["applied", "applied", "empty", "skipped", "pending"])), { applied: 2, empty: 1, skipped: 1 });
  assert.deepEqual(runCounts(run("r", "x")), { applied: 0, empty: 0, skipped: 0 });
});

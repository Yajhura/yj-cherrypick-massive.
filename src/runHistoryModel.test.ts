import { test } from "node:test";
import assert from "node:assert/strict";
import { repoName, runCounts, runsOfRepo } from "./runHistoryModel.ts";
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

test("runsOfRepo keeps only the runs of that repo, newest first as given", () => {
  assert.deepEqual(runsOfRepo(runs, "C:\\work\\api").map((r) => r.id), ["r3", "r1"]);
  assert.deepEqual(runsOfRepo(runs, "/home/me/web/").map((r) => r.id), ["r2"]);
  assert.deepEqual(runsOfRepo(runs, "/elsewhere"), []);
  assert.deepEqual(runsOfRepo([], "C:\\work\\api"), []);
});

test("runsOfRepo compares paths case-insensitively, with / or \\ and a trailing separator", () => {
  assert.deepEqual(runsOfRepo(runs, "c:/WORK/api/").map((r) => r.id), ["r3", "r1"]);
  assert.deepEqual(runsOfRepo(runs, "\\home\\me\\web").map((r) => r.id), ["r2"]);
  assert.deepEqual(runsOfRepo(runs, "C:\\work\\api2"), []);
});

test("runCounts counts applied, empty and skipped commits", () => {
  assert.deepEqual(runCounts(run("r", "x", ["applied", "applied", "empty", "skipped", "pending"])), { applied: 2, empty: 1, skipped: 1 });
  assert.deepEqual(runCounts(run("r", "x")), { applied: 0, empty: 0, skipped: 0 });
});

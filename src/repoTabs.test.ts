import { test } from "node:test";
import assert from "node:assert/strict";
import { addOrActivate, closeTab, cycleTab, findTab, moveCursor, normalizePath, recentMenu, restoreOrder, samePath, startActive } from "./repoTabs.ts";

test("paths compare case-insensitively with / and \\ normalized and trailing separators ignored", () => {
  assert.equal(normalizePath("C:\\Repos\\App\\"), "c:/repos/app");
  assert.ok(samePath("C:\\Repos\\App", "c:/repos/app/"));
  assert.ok(!samePath("C:/Repos/App", "C:/Repos/App2"));
  assert.ok(!samePath(null, "C:/a"));
  assert.equal(findTab(["C:/a", "C:/b"], "c:\\B"), 1);
  assert.equal(findTab(["C:/a"], "C:/c"), -1);
});

test("opening a repo adds a tab at the end and activates it", () => {
  assert.deepEqual(addOrActivate({ roots: ["C:/a"], active: "C:/a" }, "C:/b"), { roots: ["C:/a", "C:/b"], active: "C:/b" });
  assert.deepEqual(addOrActivate({ roots: [], active: null }, "C:/a"), { roots: ["C:/a"], active: "C:/a" });
});

test("opening a repo that is already open only activates its existing tab", () => {
  const state = { roots: ["C:/Repos/App", "C:/b"], active: "C:/b" };
  assert.deepEqual(addOrActivate(state, "c:\\repos\\app"), { roots: ["C:/Repos/App", "C:/b"], active: "C:/Repos/App" });
});

test("closing the active tab activates the tab to its right, else to its left, else none", () => {
  const roots = ["C:/a", "C:/b", "C:/c"];
  assert.deepEqual(closeTab({ roots, active: "C:/b" }, "C:/b"), { roots: ["C:/a", "C:/c"], active: "C:/c" });
  assert.deepEqual(closeTab({ roots, active: "C:/c" }, "c:\\C"), { roots: ["C:/a", "C:/b"], active: "C:/b" });
  assert.deepEqual(closeTab({ roots: ["C:/a"], active: "C:/a" }, "C:/a"), { roots: [], active: null });
});

test("closing an inactive tab keeps the active one; closing an unknown path changes nothing", () => {
  const roots = ["C:/a", "C:/b", "C:/c"];
  assert.deepEqual(closeTab({ roots, active: "C:/c" }, "C:/a"), { roots: ["C:/b", "C:/c"], active: "C:/c" });
  assert.deepEqual(closeTab({ roots, active: "C:/c" }, "C:/z"), { roots, active: "C:/c" });
});

test("cycling moves to the next or previous tab and wraps around", () => {
  const roots = ["C:/a", "C:/b", "C:/c"];
  assert.equal(cycleTab({ roots, active: "C:/a" }, 1), "C:/b");
  assert.equal(cycleTab({ roots, active: "C:/c" }, 1), "C:/a");
  assert.equal(cycleTab({ roots, active: "C:/a" }, -1), "C:/c");
  assert.equal(cycleTab({ roots: ["C:/a"], active: "C:/a" }, 1), "C:/a");
  assert.equal(cycleTab({ roots: [], active: null }, 1), null);
});

test("startup reopens the saved tabs once each and adds the cherry-pick repo when missing", () => {
  assert.deepEqual(restoreOrder(["C:/a", "c:\\A", "C:/b"], null), ["C:/a", "C:/b"]);
  assert.deepEqual(restoreOrder(["C:/a"], "C:/run"), ["C:/a", "C:/run"]);
  assert.deepEqual(restoreOrder(["C:/a", "C:/Run"], "c:/run"), ["C:/a", "C:/Run"]);
  assert.deepEqual(restoreOrder([], null), []);
});

test("the + menu lists the recent repos in order and marks the ones already open in a tab", () => {
  assert.deepEqual(recentMenu(["C:/a", "C:\\Repos\\B", "C:/c"], ["c:/repos/b/", "C:/z"]), [
    { path: "C:/a", open: false },
    { path: "C:\\Repos\\B", open: true },
    { path: "C:/c", open: false },
  ]);
  assert.deepEqual(recentMenu(["C:/a"], []), [{ path: "C:/a", open: false }]);
  assert.deepEqual(recentMenu([], ["C:/a"]), []);
});

test("the + menu lists a recent repo once even when it is saved with another spelling", () => {
  assert.deepEqual(recentMenu(["C:/a", "c:\\A\\", "C:/b"], ["C:/a"]), [
    { path: "C:/a", open: true },
    { path: "C:/b", open: false },
  ]);
});

test("arrow keys move the menu cursor and wrap around", () => {
  assert.equal(moveCursor(0, 1, 3), 1);
  assert.equal(moveCursor(2, 1, 3), 0);
  assert.equal(moveCursor(0, -1, 3), 2);
  assert.equal(moveCursor(-1, 1, 3), 0);
  assert.equal(moveCursor(-1, -1, 3), 2);
  assert.equal(moveCursor(0, 1, 0), -1);
});

test("startup activates the first preferred repo that opened, else the first tab", () => {
  const opened = ["C:/a", "C:/b"];
  assert.equal(startActive(opened, ["c:/B", "C:/a"]), "C:/b");
  assert.equal(startActive(opened, [null, "C:/gone", "C:/a"]), "C:/a");
  assert.equal(startActive(opened, [null]), "C:/a");
  assert.equal(startActive([], ["C:/a"]), null);
});

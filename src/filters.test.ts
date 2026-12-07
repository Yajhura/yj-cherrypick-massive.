import { test } from "node:test";
import assert from "node:assert/strict";
import { hashTokens, shouldClearDates } from "./filters.ts";

test("hash tokens split on spaces, commas and semicolons and keep only hex", () => {
  assert.deepEqual(hashTokens("  ABC1234, def5;  9f "), ["abc1234", "def5", "9f"]);
  assert.deepEqual(hashTokens("develop xyz"), []);
  assert.deepEqual(hashTokens(""), []);
});

test("dates are cleared when a hash finds nothing inside a date range", () => {
  assert.equal(shouldClearDates({ hash: "abc1234", since: "2026-10-28", until: "2026-10-28" }, 0), true);
  assert.equal(shouldClearDates({ hash: "abc1234", since: "2026-10-01" }, 0), true);
  assert.equal(shouldClearDates({ hash: "abc1234", until: "2026-10-01" }, 0), true);
});

test("dates stay when the hash is found in range, when there are no dates or no hash", () => {
  assert.equal(shouldClearDates({ hash: "abc1234", since: "2026-10-28", until: "2026-10-28" }, 1), false);
  assert.equal(shouldClearDates({ hash: "abc1234" }, 0), false);
  assert.equal(shouldClearDates({ hash: "abc1234", since: "", until: "" }, 0), false);
  // Other filters never clear the dates.
  assert.equal(shouldClearDates({ since: "2026-10-28", until: "2026-10-28" }, 0), false);
  assert.equal(shouldClearDates({ hash: "   ", since: "2026-10-28" }, 0), false);
  // A hash that is not hex can never be found, so the dates are kept.
  assert.equal(shouldClearDates({ hash: "develop", since: "2026-10-28" }, 0), false);
});

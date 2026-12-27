import test from "node:test";
import assert from "node:assert/strict";
import { uninstall } from "../src/bootstrap";
import { PREF_BRANCH } from "../src/types";

test("only explicit uninstall clears preferences", () => {
  const env = globalThis as any;
  const previous = env.Services;
  const deleted: string[] = [];
  try {
    env.Services = { prefs: { deleteBranch: (branch: string) => deleted.push(branch) } };
    for (const reason of [7, 8, undefined]) uninstall({}, reason);
    assert.deepEqual(deleted, []);
    uninstall({}, 6);
    assert.deepEqual(deleted, [PREF_BRANCH]);
  } finally {
    if (previous === undefined) delete env.Services;
    else env.Services = previous;
  }
});

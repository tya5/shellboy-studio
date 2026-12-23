import assert from "node:assert/strict";
import test from "node:test";
import { listedPageReads } from "./check-listed-pages.mjs";

test("every way to read a listed page is found, and the owner RPC of the same name is not", () => {
  assert.deepEqual(listedPageReads("x.ts", `
    const a = model.data.threadList.value;
    const { archivedList, listThreadIds: ids } = model.data;
    const b = data["pinnedThreads"];
    await ops.threadList({ limit: 1 });
    const rows = model.data.threadRows.value;
  `), ["x.ts:2 threadList", "x.ts:3 archivedList", "x.ts:3 listThreadIds", "x.ts:4 pinnedThreads"]);
});

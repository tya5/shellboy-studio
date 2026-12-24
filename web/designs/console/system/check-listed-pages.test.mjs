import assert from "node:assert/strict";
import test from "node:test";
import { cacheReads, cacheScans, listedPageReads, listedRowReads } from "./check-listed-pages.mjs";

test("every way to read a listed page is found, and the owner RPC of the same name is not", () => {
  assert.deepEqual(listedPageReads("x.ts", `
    const a = model.data.threadList.value;
    const { archivedList, listThreadIds: ids } = model.data;
    const b = data["pinnedThreads"];
    await ops.threadList({ limit: 1 });
    const rows = model.data.threadRows.value;
    const members = [model.data.listMembership.value, model.data.archiveMembership.value];
    const { pinnedMembership } = model.data;
  `), ["x.ts:2 threadList", "x.ts:3 archivedList", "x.ts:3 listThreadIds", "x.ts:4 pinnedThreads",
    "x.ts:7 listMembership", "x.ts:7 archiveMembership", "x.ts:8 pinnedMembership"]);
});

test("the by-ID cache may only be looked up by ID", () => {
  assert.deepEqual(cacheScans("x.ts", `
    const a = model.rowById.value.get(id);
    const b = data.threadRows.peek().has(id);
    const all = [...model.rowById.value.values()];
    const rows = model.data.threadRows.value;
    const { rowById } = model;
  `), ["x.ts:4 rowById", "x.ts:5 threadRows", "x.ts:6 rowById"]);
});

test("a screen's every use of the row map is found, a lookup by ID too", () => {
  assert.deepEqual(cacheReads("x.tsx", `
    const a = model.rowById.value.get(id);
    const b = model.data.threadRows.value.get(id);
    const { threadRows } = model.data;
    const rows = useThreadRows(model.data, [id]);
    const data: Pick<ShellboyData, "threadRows"> = model.data;
  `), ["x.tsx:2 rowById", "x.tsx:3 threadRows", "x.tsx:4 threadRows"]);
});

test("a listed row's content is read through listedRow, which is found wherever it is used", () => {
  assert.deepEqual(listedRowReads("x.ts", `
    const row = model.data.listedRow("list", id);
    const read = data.listedRow;
    const scope: Pick<ShellboyData, "listedRow"> = data;
  `), ["x.ts:2 listedRow", "x.ts:3 listedRow"]);
});

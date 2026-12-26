// Studio #558 step 11, second group: the Analytics, Resources, Rolling and Schedule sections take their state from the
// carriers. Each table is the old inline rule's output (origin/main daf2b09ea9) for every input the section is shown
// with, so the move renders nothing differently.
import { describe, expect, it } from "vitest";
import { readSubjectState } from "../../../ui-core/src/accepted-page";
import type { WalkStatus } from "../../../ui-core/src";
import { compactionState, modelUsageState, rankingState, usageDetailsState, usageEvents } from "../screens/Analytics";
import { outsideFilesState, receiptsState, resourceState } from "../screens/Resources";
import { bucketState } from "../screens/RollingOverview";

const failure = { kind: "owner", code: "internal", message: "read failed" };
const check = <T extends unknown[]>(table: readonly [...T, string][], state: (...input: T) => string) => {
  for (const row of table) expect([...row.slice(0, -1), state(...(row.slice(0, -1) as T))]).toEqual(row);
};

describe("Schedule and Service definitions", () => {
  // [definitions, loading, failed, disconnected] -> [list state, detail state for definition "a"]. A lost connection keeps
  // retained definitions in their state; only a read that failed while connected is stale, and a failed first read
  // stays failed when the connection is lost afterwards (#603).
  type Definitions = "absent" | "none" | "empty" | "some" | "found";
  const table: [Definitions, boolean, boolean, boolean, string, string][] = [
    ["none", false, false, false, "ready", "empty"], ["none", false, false, true, "unavailable", "unavailable"], ["none", false, true, false, "failed", "failed"], ["none", false, true, true, "failed", "failed"],
    ["none", true, false, false, "loading", "loading"], ["none", true, false, true, "unavailable", "unavailable"], ["none", true, true, false, "failed", "failed"], ["none", true, true, true, "failed", "failed"],
    ["empty", false, false, false, "empty", "empty"], ["empty", false, false, true, "empty", "empty"], ["empty", false, true, false, "stale", "stale"], ["empty", false, true, true, "stale", "stale"],
    ["empty", true, false, false, "empty", "empty"], ["empty", true, false, true, "empty", "empty"], ["empty", true, true, false, "stale", "stale"], ["empty", true, true, true, "stale", "stale"],
    ["some", false, false, false, "ready", "empty"], ["some", false, false, true, "ready", "empty"], ["some", false, true, false, "stale", "stale"], ["some", false, true, true, "stale", "stale"],
    ["some", true, false, false, "ready", "empty"], ["some", true, false, true, "ready", "empty"], ["some", true, true, false, "stale", "stale"], ["some", true, true, true, "stale", "stale"],
    ["found", false, false, false, "ready", "ready"], ["found", false, false, true, "ready", "ready"], ["found", false, true, false, "stale", "stale"], ["found", false, true, true, "stale", "stale"],
    ["found", true, false, false, "ready", "ready"], ["found", true, false, true, "ready", "ready"], ["found", true, true, false, "stale", "stale"], ["found", true, true, true, "stale", "stale"],
    ["absent", false, false, false, "ready", "-"], ["absent", false, false, true, "unavailable", "-"],
  ];
  it("keeps the list and detail states of every read", () => {
    for (const [definitions, loading, failed, disconnected, list, detail] of table) {
      const value = definitions === "absent" || definitions === "none" ? undefined
        : new Map(definitions === "empty" ? [] : [[definitions === "found" ? "a" : "b", {}]]);
      const read = definitions === "absent" ? undefined : { value, loading, error: failed ? failure : undefined };
      expect([definitions, loading, failed, disconnected, readSubjectState(read, disconnected, value?.size === 0),
        read ? readSubjectState(read, disconnected, !value?.get("a")) : "-"]).toEqual([definitions, loading, failed, disconnected, list, detail]);
    }
  });
});

describe("Resources", () => {
  it("storage, memory, bridge: [cut, failed]", () => check<[boolean, boolean]>([
    [false, false, "loading"], [false, true, "failed"], [true, false, "ready"], [true, true, "stale"],
  ], (cut, failed) => resourceState(cut, failed ? failure : undefined)));
  it("files outside the database: [storage cut, failed]", () => check<[boolean, boolean]>([
    [false, false, "ready"], [false, true, "ready"], [true, false, "ready"], [true, true, "stale"],
  ], (cut, failed) => outsideFilesState(cut, failed ? failure : undefined)));
  it("receipts: [cut, failed, loading, read time]", () => check<[boolean, boolean, boolean, boolean]>([
    [false, false, false, false, "loading"], [false, false, false, true, "empty"], [false, false, true, false, "loading"], [false, false, true, true, "loading"],
    [false, true, false, false, "failed"], [false, true, false, true, "failed"], [false, true, true, false, "failed"], [false, true, true, true, "failed"],
    [true, false, false, false, "ready"], [true, false, false, true, "ready"], [true, false, true, false, "ready"], [true, false, true, true, "ready"],
    [true, true, false, false, "stale"], [true, true, false, true, "stale"], [true, true, true, false, "stale"], [true, true, true, true, "stale"],
  ], (cut, failed, loading, readAt) => receiptsState({ value: cut ? {} : undefined, error: failed ? failure : undefined, loading, readAt: readAt ? "2026-12-23T00:00:00Z" : undefined })));
  it("caches, as shown (some caches, or none with a memory failure): [caches, failed]", () => check<["none" | "some", boolean]>([
    ["none", true, "failed"], ["some", false, "ready"], ["some", true, "stale"],
  ], (caches, failed) => resourceState(caches === "some", failed ? "memory read failed" : undefined, false)));
  it("index spaces: [facts, failed]", () => check<["none" | "empty" | "spaces" | "truncated", boolean]>([
    ["none", false, "loading"], ["none", true, "failed"], ["empty", false, "empty"], ["empty", true, "stale"],
    ["spaces", false, "ready"], ["spaces", true, "stale"], ["truncated", false, "ready"], ["truncated", true, "stale"],
  ], (facts, failed) => resourceState(facts !== "none", failed ? failure : undefined, facts === "empty")));
});

describe("Analytics walks (from accepted cuts)", () => {
  const walk = (status: WalkStatus, groups = 0) => ({ status, groups: new Map(Array.from({ length: groups }, (_, i) => [String(i), {} as never])) });
  it("model breakdown: [groups, status, complete]", () => check<[number, WalkStatus, boolean]>([
    [0, "idle", false, "loading"], [0, "loading", false, "loading"], [0, "stopped", false, "ready"], [0, "failed", false, "unavailable"],
    [0, "done", false, "ready"], [0, "done", true, "empty"], [1, "idle", false, "ready"], [1, "loading", false, "ready"],
    [1, "stopped", false, "ready"], [1, "failed", false, "ready"], [1, "done", false, "ready"], [1, "done", true, "ready"],
  ], (groups, status, complete) => modelUsageState(walk(status, groups), complete)));
  it("Thread ranking: [rows, status, complete]", () => check<[number, WalkStatus, boolean]>([
    [0, "idle", false, "unavailable"], [0, "loading", false, "loading"], [0, "stopped", false, "unavailable"], [0, "failed", false, "unavailable"],
    [0, "done", false, "unavailable"], [0, "done", true, "empty"], [1, "idle", false, "unavailable"], [1, "loading", false, "loading"],
    [1, "stopped", false, "unavailable"], [1, "failed", false, "unavailable"], [1, "done", false, "unavailable"], [1, "done", true, "ready"],
  ], (rows, status, complete) => rankingState(walk(status), complete, rows)));
  it("detailed Thread usage: [rows, status, complete]", () => check<[number, WalkStatus, boolean]>([
    [0, "idle", false, "unavailable"], [0, "loading", false, "loading"], [0, "stopped", false, "unavailable"], [0, "failed", false, "unavailable"],
    [0, "done", false, "unavailable"], [0, "done", true, "empty"], [1, "idle", false, "ready"], [1, "loading", false, "ready"],
    [1, "stopped", false, "ready"], [1, "failed", false, "ready"], [1, "done", false, "ready"], [1, "done", true, "ready"],
  ], (rows, status, complete) => usageDetailsState(walk(status), complete, rows)));
  // The one changed count: before, every walk state gave an exact count. Now only a complete walk does.
  it("detailed Thread usage, Events column: [compactions, complete] -> [count, exact]", () => {
    const table: [number, boolean, number, boolean][] = [[0, false, 0, false], [3, false, 3, false], [0, true, 0, true], [3, true, 3, true]];
    for (const [compactions, complete, count, exact] of table)
      expect([compactions, complete, usageEvents(compactions, complete)]).toEqual([compactions, complete, { count, exact }]);
  });
  it("compaction effect: [events, failed, Thread, status]", () => check<[number, boolean, boolean, WalkStatus]>([
    [0, false, false, "idle", "failed"], [0, false, false, "loading", "failed"], [0, false, false, "stopped", "failed"], [0, false, false, "failed", "failed"],
    [0, false, false, "done", "failed"], [0, false, true, "idle", "failed"], [0, false, true, "loading", "loading"], [0, false, true, "stopped", "empty"],
    [0, false, true, "failed", "empty"], [0, false, true, "done", "empty"], [0, true, false, "idle", "failed"], [0, true, false, "loading", "failed"],
    [0, true, false, "stopped", "failed"], [0, true, false, "failed", "failed"], [0, true, false, "done", "failed"], [0, true, true, "idle", "failed"],
    [0, true, true, "loading", "failed"], [0, true, true, "stopped", "failed"], [0, true, true, "failed", "failed"], [0, true, true, "done", "failed"],
    [1, false, false, "idle", "ready"], [1, false, false, "loading", "ready"], [1, false, false, "stopped", "ready"], [1, false, false, "failed", "ready"],
    [1, false, false, "done", "ready"], [1, false, true, "idle", "ready"], [1, false, true, "loading", "ready"], [1, false, true, "stopped", "ready"],
    [1, false, true, "failed", "ready"], [1, false, true, "done", "ready"], [1, true, false, "idle", "stale"], [1, true, false, "loading", "stale"],
    [1, true, false, "stopped", "stale"], [1, true, false, "failed", "stale"], [1, true, false, "done", "stale"], [1, true, true, "idle", "stale"],
    [1, true, true, "loading", "stale"], [1, true, true, "stopped", "stale"], [1, true, true, "failed", "stale"], [1, true, true, "done", "stale"],
  ], (events, failed, thread, status) => compactionState({ events: Array(events).fill({}), error: failed ? failure : undefined, threadId: thread ? "t1" : undefined, status })));
});

it("Rolling bucket drilldown, as shown (rows, or a complete cut): [rows, stale]", () => check<[number, boolean | undefined]>([
  [0, undefined, "empty"], [0, false, "empty"], [0, true, "empty"], [1, undefined, "ready"], [1, false, "ready"], [1, true, "stale"],
], (rows, stale) => bucketState(rows, stale)));

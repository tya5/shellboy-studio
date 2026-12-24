import { describe, expect, it } from "vitest";
import { beginThreadWork, coreDemand, corePage, initThreadWork, markThreadWork, projectCoreWork,
  retireLabels, selectCoreScope, settleLabels, settleThreadWork, workDemand } from "../src/store-work";
import type { WorkItem } from "../src/protocol";

const scope = { hint: 0, owner: {}, live: 0, cancellation: {}, readable: true };
const message = (id: string, state = "held"): WorkItem => ({ kind: "message", id, message_id: id, thread_id: "t", state });
const refused = { ok: false, error: { kind: "owner", code: "unavailable", message: "unavailable" } } as const;

describe("Work transitions", () => {
  it("qualifies Core pages by the exact watcher scope and preserves incomplete and deduplicated output", () => {
    const opened = coreDemand({ refs: 0 }, true);
    expect(opened.start).toBe(true);
    const state = selectCoreScope(opened.state, "core");
    const receipt = state.scope!;
    const shell: WorkItem = { kind: "shell", id: "s", thread_id: "t", state: "running" };
    const first = { items: [message("m"), shell], next_cursor: "tail" };
    const last = { items: [shell], next_cursor: "tail" };
    expect(corePage(state, receipt, true, new Set(), 0, { ok: true, value: first })).toMatchObject({ kind: "page", next: "tail" });
    expect(corePage(state, receipt, true, new Set(["tail"]), 1, { ok: true, value: last })).toMatchObject({ kind: "page", next: undefined });
    expect(corePage(state, receipt, true, new Set(), 3, { ok: true, value: first })).toMatchObject({ kind: "page", next: undefined });
    expect(projectCoreWork(state, { pages: [first, last] })).toMatchObject({ snapshot: { instance: "core", rows: [shell], complete: false } });
    expect(coreDemand(state, false).stop).toBe(true);
    expect(corePage(selectCoreScope(state, "core"), receipt, true, new Set(), 0, refused)).toEqual({ kind: "obsolete" });
  });

  // Studio issue 603: Work only an earlier instance answered is read again when demanded, even without a hint.
  it("reads unconfirmed Work when it is demanded, and empties Work for another data directory", () => {
    const first = workDemand(initThreadWork(), true, true);
    const begun = beginThreadWork(first.state, scope)!;
    const settled = settleThreadWork(begun.state, begun.receipt, scope, { ok: true, value: { items: [message("kept")] } });
    expect(settled.kind).toBe("accepted");
    const released = workDemand((settled as { state: ReturnType<typeof initThreadWork> }).state, false, true).state;
    const replaced = markThreadWork(released, "replaced");
    expect(replaced.status).toMatchObject({ unconfirmed: true, stale: false });
    expect(workDemand(replaced, true, true).request).toBe(true);
    expect(markThreadWork(replaced, "moved").status).toMatchObject({ value: undefined, stale: true });
  });

  it("retires held status success and refusal across last release and reattach", () => {
    const demand = workDemand(initThreadWork(), true, true);
    const held = beginThreadWork(demand.state, scope)!;
    const released = workDemand(held.state, false, true);
    const reattached = workDemand(released.state, true, true);
    expect(reattached.request).toBe(true);
    const success = { ok: true as const, value: { items: [message("next")] } };
    for (const outcome of [success, refused]) {
      expect(settleThreadWork(reattached.state, held.receipt, scope, outcome)).toEqual({ kind: "obsolete" });
    }
    const next = beginThreadWork(reattached.state, scope)!;
    expect(settleThreadWork(next.state, next.receipt, scope, success)).toMatchObject({ kind: "accepted", ids: ["next"] });
  });

  it("settles labels for the accepted Work cut across refusal, but not for a successor with the same item ID", () => {
    const demand = workDemand(initThreadWork(), true, true);
    expect(demand.request).toBe(true);
    const start = beginThreadWork(demand.state, scope)!;
    const page = { ok: true as const, value: { items: [message("same"), message("ignored", "done")] } };
    const first = settleThreadWork(start.state, start.receipt, scope, page);
    if (first.kind !== "accepted") throw new Error("first cut refused");
    expect(first.ids).toEqual(["same"]);
    const pending = beginThreadWork(first.state, scope)!;
    expect(settleThreadWork(pending.state, pending.receipt, { ...scope, live: 1 }, refused)).toEqual({ kind: "obsolete" });
    const fail = settleThreadWork(pending.state, pending.receipt, scope, refused);
    if (fail.kind !== "refused") throw new Error("refusal lost");
    expect(fail.state.status).toMatchObject({ loading: false, stale: true, value: page.value });
    const labelled = settleLabels(fail.state, start.receipt, scope.owner, true, [["same", "first excerpt"]])!;
    expect(labelled.labels?.bodies?.get("same")).toBe("first excerpt");
    expect(markThreadWork(labelled, "pause").labels?.bodies?.get("same")).toBe("first excerpt");
    const replacement = settleThreadWork(pending.state, pending.receipt, scope, page);
    if (replacement.kind !== "accepted") throw new Error("second cut refused");
    expect(settleLabels(replacement.state, start.receipt, scope.owner, true, [["same", "old"]])).toBeUndefined();
    const afterCleanup = retireLabels(replacement.state, start.receipt);
    expect(settleLabels(afterCleanup, pending.receipt, scope.owner, true, [["same", "new"]])?.labels?.bodies?.get("same")).toBe("new");
  });
});

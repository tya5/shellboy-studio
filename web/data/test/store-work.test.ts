import { describe, expect, it } from "vitest";
import { beginThreadWork, initThreadWork, markThreadWork, projectCoreWork,
  retireLabels, settleLabels, settleThreadWork, workDemand } from "../src/store-work";
import type { WorkItem } from "../src/protocol";

const scope = { hint: 0, owner: {}, live: 0, cancellation: {}, readable: true };
const message = (id: string, state = "held"): WorkItem => ({ kind: "message", id, message_id: id, thread_id: "t", state });
const refused = { ok: false, error: { kind: "owner", code: "unavailable", diagnosticText: "unavailable" } } as const;

describe("Work transitions", () => {
  it("proves Core work only by the current instance's own answer, and shows a kept or refused list without that proof (Studio issue 674)", () => {
    const shell: WorkItem = { kind: "shell", id: "s", thread_id: "t", state: "running" };
    const cut = { value: { instance: "core", pages: [{ items: [message("m"), shell], next_cursor: "tail" }, { items: [shell], next_cursor: "tail" }] },
      depth: 2, complete: false, token: {}, leases: [], keyed: new Map() };
    const mode = { attachment: "active", readiness: "ready" } as const;
    const snapshot = { instance: "core", rows: [shell], complete: false };
    expect(projectCoreWork({ mode, cut })).toEqual({ snapshot, proof: true, reading: false, readable: true });
    expect(projectCoreWork({ mode, cut: { ...cut, unconfirmed: true } })).toEqual({ snapshot, proof: false, reading: false, readable: true });
    expect(projectCoreWork({ mode: { ...mode, readiness: "unavailable" }, cut })).toMatchObject({ snapshot, proof: false, readable: false });
    expect(projectCoreWork({ mode: { ...mode, attachment: "cooled" }, cut }).proof).toBe(false);
    expect(projectCoreWork({ mode, cut, failure: { kind: "section", error: refused.error } })).toEqual({ snapshot, proof: false, error: refused.error, reading: false, readable: true });
    expect(projectCoreWork({ mode })).toEqual({ proof: false, reading: false, readable: true });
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

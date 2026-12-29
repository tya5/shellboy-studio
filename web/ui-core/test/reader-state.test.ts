import { signalArrival } from "../../test-support/signal-arrival";
import { DEFAULT_RETAINED_BYTES } from "../../data/src/retained-budget";
// Stop, recovery and the selected step on the long-thread reader, after scrolling away from the end.
import { describe, expect, it } from "vitest";
import { flush, settle } from "../../data/test/harness";
import { fixtureModel } from "./fixture";
import { WindowOwner } from "./window-owner";

async function open(thread: string) {
  const owner = new WindowOwner(400);
  owner.decorate = (i, item) =>
    i === 390 ? { ...item, kind: "assistant_response", execution_count: 1, executions: [{ execution_id: "ex-far", command_excerpt: "make", state: "exited" }] }
      : i === 395 ? { ...item, provenance: { notification: { kind: "turn_started" } } } : item;
  const r = await fixtureModel({
    route: "conversation", threadId: thread, capabilities: ["history.window"], settle: false,
    configure: (db) => {
      const base = db.answer.bind(db);
      db.answer = c => {
        if (c.command === "history.window") return owner.answer(c);
        return base(c);
      };
    },
  });
  await settle(r.t, r.db);
  const w = r.model.binding.value?.longReader.value!;
  const goTo = async (ordinal: number, evictCold = false) => {
    while (ordinal < (w.renderRange()?.first ?? 0)) {
      const first = w.renderRange()!.first;
      w.requestOlder();
      await settle(r.t, r.db);
      expect(w.renderRange()!.first).toBeLessThan(first);
    }
    if (ordinal > (w.renderRange()?.last ?? 0)) {
      w.jumpToEnd();
      await settle(r.t, r.db);
    }
    w.view(w.offsetOf(ordinal), 600, false);
    if (evictCold) {
      const budget = r.model.data.retainedBudget;
      budget.setLimit(budget.usage.peek().pinned);
      budget.setLimit(DEFAULT_RETAINED_BYTES);
    }
    await flush();
  };
  return { ...r, w, goTo };
}

describe("the reader keeps Stop, recovery and steps working", () => {
  it("Stop does not depend on which window is held", async () => {
    const { model, goTo } = await open("lead");
    expect(model.controls.value?.stopRun).toMatchObject({ runId: expect.any(String) });
    await goTo(150, true);
    expect(model.controls.value?.stopRun).toMatchObject({ runId: expect.any(String) });
  });

  it("recovery and retry show for a Thread in recovery after scrolling away", async () => {
    const { model, goTo, w } = await open("broken");
    expect(model.recovery.value).toBeDefined();
    expect(model.recovery.value?.retry).toMatchObject({ target: { runId: "run-2" } });
    await goTo(150, true);
    expect(w.renderRange()!.last).toBeLessThan(300); // the end is out of view
    expect(model.recovery.value?.message).toContain("connection interrupted");
    expect(model.recovery.value?.retry).toMatchObject({ target: { runId: "run-2" } });
  });

  it("the selected step is found while its window is held, and not walked for", async () => {
    const { model, goTo, t } = await open("lead");
    model.openInPanel({ kind: "step", id: "ex-far" });
    expect(model.selectedStep.value?.command).toBe("make");
    await goTo(250);
    expect(model.selectedStep.value?.command).toBe("make"); // still resident
    await goTo(150, true);
    expect(model.selectedStep.value).toBeUndefined();
    expect(t.calls("history.list")).toHaveLength(0);
  });
});


it("loads and refreshes the family only on the Branches route", async () => {
  let node = "old-fork";
  let inBranches = false;
  const forbidden: unknown[] = [];
  const { model, t, db, data } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: [], ownerResponds(call) {
    if (call.command !== "thread.branches" || (call.args as { range?: unknown }).range || inBranches) return true;
    forbidden.push(call.args);
    return false;
  }, configure(db) {
    const answer = db.answer.bind(db);
    db.answer = call => {
      if (call.command !== "thread.branches") return answer(call);
      const request = call.args as { revision: number; range?: { first_ordinal: number; last_ordinal: number } };
      if (request.range) return { ok: true, result: { thread_id: "lead", revision: request.revision, status: "current", marks: [] } };
      return { ok: true, result: {
      thread_id: "lead", root_thread_id: "lead", family_threads: 2,
      items: [{ thread_id: "lead", state: "current", selection_revision: 1 }, {
        thread_id: "child", parent_thread_id: "lead", selection_revision: 1,
        divergence: { node_id: node, ordinal: 1, parent_selection_revision: 1 },
      }],
    } }; };
  } });
  const hint = (thread_id: string) => t.push({ t: "changed", list: true, thread_ids: [thread_id], config_changed: false });
  try {
    inBranches = true;
    model.applyRoute({ view: "branches", threadId: "lead" });
    await settle(t, db);
    expect(model.branches.graph.value?.byId.get("child")?.item.divergence?.nodeId).toBe("old-fork");
    hint("unrelated");
    await settle(t, db);
    expect(model.branches.graph.value?.byId.get("child")?.item.divergence?.nodeId).toBe("old-fork");
    node = "new-fork";
    hint("child");
    await settle(t, db);
    expect(model.branches.graph.value?.byId.get("child")?.item.divergence?.nodeId).toBe("new-fork");
    node = "replacement-owner-fork";
    t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { protocol_version: 71, instance_id: "replacement", capabilities: [] } } });
    await settle(t, db);
    expect(model.branches.graph.value?.byId.get("child")?.item.divergence?.nodeId).toBe("replacement-owner-fork");
    inBranches = false;
    model.applyRoute({ view: "conversation", threadId: "lead" });
    hint("lead");
    await settle(t, db);
    inBranches = true;
    const nextFamily = () => t.request("thread.branches", call => {
      const args = call.args as { thread_id?: string; range?: unknown };
      return args.thread_id === "lead" && !args.range;
    });
    const refused = signalArrival(() => {
      const error = model.branches.state.value.error;
      return error?.kind === "owner" && error.code === "invalid_state" && error.diagnosticText === "Family unavailable" ? error : undefined;
    });
    try {
      const refusal = nextFamily();
      model.applyRoute({ view: "branches", threadId: "lead", nodeId: "node-2" });
      t.ownerError((await refusal).id, "invalid_state", "Family unavailable");
      await refused.promise;
      expect(model.branches.target.value).toBeUndefined();
    } finally { refused.dispose(); }
    const admitted = signalArrival(() => {
      const target = model.branches.target.value;
      return target?.threadId === "lead" && target.nodeId === "node-2" ? target : undefined;
    });
    try {
      const admission = nextFamily();
      hint("lead");
      const request = await admission;
      const response = db.answer(request);
      if (!response.ok) throw new Error("expected a valid family page");
      t.ok(request.id, response.result);
      expect(await admitted.promise).toMatchObject({ threadId: "lead", nodeId: "node-2" });
    } finally { admitted.dispose(); }
    expect(forbidden).toEqual([]);
  } finally { model.dispose(); data.stop(); }
});

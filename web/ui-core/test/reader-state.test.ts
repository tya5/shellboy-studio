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
  const w = r.model.longReader.value!;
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
    expect(model.canStop.value).toBe(true);
    await goTo(150, true);
    expect(model.canStop.value).toBe(true);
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
  let fail = false;
  const forbidden: unknown[] = [];
  const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: [], configure(db) {
    const answer = db.answer.bind(db);
    db.answer = call => {
      if (call.command !== "thread.branches") return answer(call);
      const request = call.args as { revision: number; spans?: { first_ordinal: number; last_ordinal: number }[] };
      if (request.spans) return { ok: true, result: { thread_id: "lead", revision: request.revision, status: "current", spans: request.spans.map(span => ({ ...span, marks: [] })) } };
      if (fail) return { ok: false, code: "invalid_state", message: "Family unavailable" };
      return { ok: true, result: {
      thread_id: "lead", root_thread_id: "lead", family_threads: 2,
      items: [{ thread_id: "lead", state: "current", selection_revision: 1 }, {
        thread_id: "child", parent_thread_id: "lead", selection_revision: 1,
        divergence: { node_id: node, ordinal: 1, parent_selection_revision: 1 },
      }],
    } }; };
  } });
  t.onCall = call => {
    if (call.command === "thread.branches" && !(call.args as { spans?: unknown[] }).spans && !inBranches) {
      forbidden.push(call.args);
      throw new Error("Conversation must not request a family page");
    }
  };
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
    fail = true;
    model.applyRoute({ view: "branches", threadId: "lead", nodeId: "node-2" });
    await settle(t, db);
    expect(model.branches.state.value.error).toMatchObject({ kind: "owner", code: "invalid_state" });
    expect(model.branches.target.value).toBeUndefined();
    fail = false;
    hint("lead");
    await settle(t, db);
    expect(model.branches.target.value).toMatchObject({ threadId: "lead", nodeId: "node-2" });
    expect(forbidden).toEqual([]);
  } finally { model.dispose(); }
});

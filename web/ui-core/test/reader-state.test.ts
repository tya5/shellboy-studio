import { DEFAULT_RETAINED_BYTES } from "../../data/src/retained-budget";
// Stop, recovery, branch marks and the selected step on the long-thread reader, after scrolling away from the end.
import { describe, expect, it } from "vitest";
import { materializeHistoryPresentation } from "../src/conversation";
import { flush, settle } from "../../data/test/harness";
import { fixtureModel } from "./fixture";
import { WindowOwner } from "./window-owner";

async function open(thread: string) {
  const owner = new WindowOwner(400);
  owner.decorate = (i, item) =>
    i === 390 ? { ...item, kind: "assistant_response", execution_count: 1, executions: [{ execution_id: "ex-far", command_excerpt: "make", state: "exited" }] } : item;
  const r = await fixtureModel({
    route: "conversation", threadId: thread, capabilities: ["history.window"], settle: false,
    configure: (db) => {
      const base = db.answer.bind(db);
      db.answer = (c) => (c.command === "history.window" ? owner.answer(c) : base(c));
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

describe("the reader keeps Stop, recovery, marks and steps working", () => {
  it("Stop does not depend on which window is held", async () => {
    const { model, goTo } = await open("lead");
    expect(model.canStop.value).toBe(true);
    await goTo(150, true);
    expect(model.canStop.value).toBe(true);
  });

  it("recovery and retry show for a Thread in recovery after scrolling away", async () => {
    const { model, goTo, w } = await open("broken");
    expect(model.recovery.value).toBeDefined();
    expect(model.canRetry.value).toBe(true);
    await goTo(150, true);
    expect(w.renderRange()!.last).toBeLessThan(300); // the end is out of view
    expect(model.recovery.value?.message).toContain("connection interrupted");
    expect(model.canRetry.value).toBe(true);
  });

  it("branch marks follow the windows in view", async () => {
    const { model, goTo, w } = await open("lead");
    await goTo(390);
    model.marks.value = new Map([["n0-396", 2]]);
    expect(w.isLoaded(396)).toBe(true);
    expect(model.rowMarks.value.get("n0-396")).toEqual({ nodeId: "n0-396", branches: 2 });
    await goTo(150, true);
    expect(w.isLoaded(396)).toBe(false);
    expect(model.rowMarks.value.size).toBe(0);
    await goTo(396);
    expect(w.isLoaded(396)).toBe(true);
    expect(model.marks.value.get("n0-396")).toBe(2);
    expect(model.rowMarks.value.get("n0-396")).toEqual({ nodeId: "n0-396", branches: 2 });
  });

  it("a mark on a retained canonical event stays on its actual node row", async () => {
    const { model, goTo, w } = await open("lead");
    await goTo(390);
    model.marks.value = new Map([["n0-395", 1]]); // 395 % 7 === 3: a retained event record.
    const view = materializeHistoryPresentation(w.rangeItems());
    const event = view.rows.find(row => row.id === "n0-395");
    expect(event).toMatchObject({ type: "note", kind: "record", text: "" });
    expect(view.nodeIdByRowId.get(event!.id)).toBe("n0-395");
    expect(model.rowMarks.value.get(event!.id)).toEqual({ nodeId: "n0-395", branches: 1 });
    expect(model.rowMarks.value.has("n0-394")).toBe(false);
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

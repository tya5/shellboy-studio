import { describe, expect, it } from "vitest";
import { WINDOW_NODES } from "../src/window";
import { rig } from "./window-owner";

describe("loaded history edges", () => {
  it("starts at the loaded tail and prefetches the preceding window at its upper edge", async () => {
    const r = await rig(1000);
    await r.settle();
    expect(r.w.renderRange()).toEqual({ first: 900, last: 999 });
    r.w.view(0, 600, false);
    r.pause();
    await r.settle();
    expect(r.w.renderRange()).toEqual({ first: 800, last: 999 });
    r.w.dispose();
    r.data.stop();
  });
  it("evicts cold rows at byte pressure but not at the old count cap", async () => {
    // Seventeen pages witness the removal of the old sixteen-window cap.
    const total = 17 * WINDOW_NODES;
    const tail = total - 1;
    const r = await rig(total);
    try {
      await r.settle();
      while (r.w.renderRange()!.first > 0) {
        const first = r.w.renderRange()!.first;
        r.w.requestOlder();
        await r.settle();
        expect(r.w.renderRange()!.first).toBeLessThan(first);
      }
      expect(r.w.windowsHeld).toBeGreaterThan(16);
      expect(r.w.isLoaded(tail)).toBe(true);
      r.w.view(0, 600, false);
      const budget = r.data.retainedBudget;
      const pinned = budget.usage.peek().pinned;
      expect(pinned).toBeGreaterThan(0);
      budget.setLimit(pinned);
      expect(budget.usage.peek().used).toBe(pinned);
      expect(r.w.isLoaded(tail)).toBe(false);
      expect(r.w.isLoaded(0)).toBe(true);
    } finally { r.w.dispose(); r.data.stop(); }
  });

  it("loads a visible adjacent page even when its pins exceed budget", async () => {
    const r = await rig(1000);
    try {
      await r.settle();
      r.w.view(0, 600, false);
      const budget = r.data.retainedBudget;
      budget.setLimit(budget.usage.peek().pinned);
      const before = r.calls().length;
      r.pause();
      await r.settle();
      expect(r.calls()).toHaveLength(before + 1);
      expect(r.w.renderRange()).toEqual({ first: 800, last: 999 });
      expect(r.w.error.value).toBeUndefined();
    } finally { r.w.dispose(); r.data.stop(); }
  });

});

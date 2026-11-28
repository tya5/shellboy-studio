import { DEFAULT_RETAINED_BYTES, RetainedBudget } from "../src/retained-budget";
import { describe, expect, it } from "vitest";
import { PageRun } from "../src/page-run";
import { ShellboyData } from "../src/store";
import { FakeTransport, flush } from "./harness";

describe("PageRun continuation", () => {
  it("reuses a cold page without reading and drops it on the owner hint", async () => {
    const budget = new RetainedBudget();
    const data = new ShellboyData({ retainedBudget: budget, transport: new FakeTransport() });
    const pages = new PageRun<number>(data, n => n, "bad cursor");
    let hint = () => {};
    let reads = 0;
    const open = () => pages.observe(notify => { hint = notify; return { close() {} }; }, async () => ({
      ok: true, value: { page: { items: [++reads] } },
    }), "scope");
    const first = open();
    await flush();
    expect(pages.state.value.items).toEqual([1]);
    first();
    expect(pages.state.value.items).toEqual([]);
    expect(budget.usage.value.used).toBeGreaterThan(0);
    expect(budget.usage.value.pinned).toBe(0);
    const second = open();
    first();
    expect(pages.state.value.items).toEqual([1]);
    expect(reads).toBe(1);
    second();
    hint();
    expect(budget.usage.value.used).toBe(0);
    open();
    await flush();
    expect(pages.state.value.items).toEqual([2]);
    pages.close();
  });
  it("keeps each scope's admitted prefix on a refused append and on cancellation", async () => {
    const budget = new RetainedBudget();
    const data = new ShellboyData({ retainedBudget: budget, transport: new FakeTransport() });
    const run = new PageRun<string>(data, row => row, "bad cursor");
    const reads: (string | undefined)[] = [];
    let settleAppend: () => void = () => {};
    let hold = false;
    const open = () => run.observe("a", async cursor => {
      reads.push(cursor);
      if (cursor && hold) await new Promise<void>(resolve => { settleAppend = resolve; });
      return { ok: true, value: { page: cursor ? { items: ["next"], next_cursor: "end" } : { items: ["first"], next_cursor: "next" } } };
    });
    open();
    await flush();
    const limit = budget.usage.peek().pinned;
    budget.setLimit(limit);
    await run.more();
    expect(run.state.peek()).toMatchObject({ items: ["first"], cursor: "next", capped: true });
    budget.setLimit(DEFAULT_RETAINED_BYTES);
    const other = () => run.observe("b", async () => ({ ok: true, value: { page: { items: ["other"] } } }));
    other();
    await flush();
    open();
    expect(run.state.peek()).toMatchObject({ items: ["first"], cursor: "next" });
    hold = true;
    const append = run.more();
    other();
    settleAppend();
    await append;
    open();
    expect(run.state.peek()).toMatchObject({ items: ["first"], cursor: "next" });
    expect(reads).toEqual([undefined, "next", "next"]);
    run.close();
  });

  it("repairs an evicted first page without reading its resident successor", async () => {
    const budget = new RetainedBudget();
    const data = new ShellboyData({ retainedBudget: budget, transport: new FakeTransport() });
    const pages = new PageRun<number>(data, n => n, "bad cursor");
    const reads: (string | undefined)[] = [];
    const open = () => pages.observe("thread", async cursor => {
      reads.push(cursor);
      return { ok: true, value: { page: cursor ? { items: [2] } : { items: [1], next_cursor: "next" } } };
    });
    const close = open();
    await flush();
    const first = budget.usage.peek().used;
    await pages.more();
    close();
    budget.setLimit(budget.usage.peek().used - first);
    budget.setLimit(DEFAULT_RETAINED_BYTES);
    open();
    await flush();
    expect(pages.state.peek()).toMatchObject({ items: [1, 2], complete: true });
    expect(reads).toEqual([undefined, "next", undefined]);
    pages.close();
  });

  it("publishes the refreshed prefix and retries only the refused continuation", async () => {
    const budget = new RetainedBudget();
    const data = new ShellboyData({ retainedBudget: budget, transport: new FakeTransport() });
    const pages = new PageRun<number>(data, n => n, "bad cursor");
    let hint = () => {};
    let refreshed = false;
    let refuse = false;
    const reads: (string | undefined)[] = [];
    pages.observe(notify => { hint = notify; return { close() {} }; }, async cursor => {
      reads.push(cursor);
      if (cursor && refuse) budget.setLimit(budget.usage.peek().pinned);
      return { ok: true, value: { page: cursor ? { items: [refreshed ? 4 : 2] } : { items: [refreshed ? 3 : 1], next_cursor: refreshed ? "fresh" : "old" } } };
    });
    await flush();
    await pages.more();
    refreshed = refuse = true;
    hint();
    await flush();
    expect(pages.state.peek()).toMatchObject({ items: [3], cursor: "fresh", capped: true });
    refuse = false;
    budget.setLimit(DEFAULT_RETAINED_BYTES);
    await pages.more();
    expect(pages.state.peek()).toMatchObject({ items: [3, 4], complete: true });
    expect(reads).toEqual([undefined, "old", undefined, "fresh", "fresh"]);
    pages.close();
  });

  it("consumes a newer hint after a refused refresh page without retrying Show more", async () => {
    const budget = new RetainedBudget();
    const data = new ShellboyData({ retainedBudget: budget, transport: new FakeTransport() });
    const pages = new PageRun<number>(data, n => n, "bad cursor");
    let hint = () => {};
    let generation = 0;
    const reads: (string | undefined)[] = [];
    pages.observe(notify => { hint = notify; return { close() {} }; }, async cursor => {
      reads.push(cursor);
      if (cursor === "refused") {
        generation = 2;
        hint();
        return { ok: true, value: { page: { items: Array.from({length: 1000}, (_, i) => 100 + i) } } };
      }
      return { ok: true, value: { page: cursor ? { items: [2] } : generation === 2 ? { items: [4] } :
        { items: [generation ? 3 : 1], next_cursor: generation ? "refused" : "old" } } };
    });
    await flush();
    await pages.more();
    budget.setLimit(budget.usage.peek().pinned * 2);
    generation = 1;
    hint();
    await flush();
    expect(pages.state.peek()).toMatchObject({ items: [4], complete: true });
    expect(reads).toEqual([undefined, "old", undefined, "refused", undefined]);
    pages.close();
  });

  it("requalifies a retained prefix when leaving cancels a held hint refresh", async () => {
    const budget = new RetainedBudget();
    const pages = new PageRun<number>(new ShellboyData({ retainedBudget: budget, transport: new FakeTransport() }), n => n, "bad cursor");
    let hint = () => {};
    let release = () => {};
    let fresh = false;
    let hold = false;
    const reads: (string | undefined)[] = [];
    const open = () => pages.observe(notify => { hint = notify; return { close() {} }; }, async cursor => {
      reads.push(cursor);
      if (hold) await new Promise<void>(resolve => { release = resolve; });
      return { ok: true, value: { page: cursor ? { items: [fresh ? 4 : 2] } : { items: [fresh ? 3 : 1], next_cursor: fresh ? "new" : "old" } } };
    }, "scope");
    const leave = open();
    await flush();
    await pages.more();
    expect(pages.state.peek()).toMatchObject({ items: [1, 2], complete: true });
    hold = true;
    hint();
    leave();
    expect(budget.usage.peek().used).toBeGreaterThan(0);
    expect(budget.usage.peek().pinned).toBe(0);
    hold = false;
    fresh = true;
    open();
    release();
    await flush();
    expect(pages.state.peek()).toMatchObject({ items: [3, 4], complete: true });
    expect(reads).toEqual([undefined, "old", undefined, undefined, "new"]);
    pages.close();
  });

  it("replays the full loaded prefix after more crosses 128 empty pages", async () => {
    const pages = new PageRun<number>(new ShellboyData({ retainedBudget: new RetainedBudget(), transport: new FakeTransport() }), n => n, "bad cursor");
    let hint = () => {};
    let reads = 0;
    pages.observe(notify => { hint = notify; return { close() {} }; }, async cursor => {
      ++reads;
      const index = Number(cursor ?? 0);
      return { ok: true, value: { page: index < 130 ? { items: [], next_cursor: String(index + 1) } : { items: [1] } } };
    });
    await flush();
    for (let i = 0; i < 129; i++) await pages.more();
    expect(pages.state.value).toMatchObject({ items: [], cursor: "130", capped: false, complete: false });
    await pages.more();
    expect(pages.state.value).toMatchObject({ items: [1], capped: false, complete: true });
    const beforeHint = reads;
    hint(); await flush(512);
    expect(reads - beforeHint).toBe(131);
    expect(pages.state.value).toMatchObject({ items: [1], cursor: undefined, loading: false, capped: false, complete: true });
    pages.close();
  });
});

import { RetainedBudget } from "../src/retained-budget";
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

import { describe, expect, it } from "vitest";
import { ReadCache, ReadLease } from "../src/read-cache";
import { RetainedBudget } from "../src/retained-budget";
import type { Outcome } from "../src/errors";

const success = (value: string): Outcome<string> => ({ ok: true, value });

describe("owner read cache", () => {
  it("pins visible responses over budget and evicts them after the view leaves", async () => {
    const budget = new RetainedBudget();
    const cache = new ReadCache(budget, () => ({ close() {}, cool() {} }));
    const display = new ReadLease();
    budget.setLimit(budget.usage.peek().pinned);
    expect(await cache.read("thread", "request", display, async () => success("visible"))).toEqual(success("visible"));
    expect(budget.usage.peek().pinned).toBeGreaterThan(0);
    display.close();
    expect(budget.usage.peek()).toEqual({ pinned: 0, used: 0 });
  });

  it("settles and charges a leased result without reusing it after a hint", async () => {
    const budget = new RetainedBudget();
    const cache = new ReadCache(budget, () => ({ close() {}, cool() {} }));
    const display = new ReadLease(true);
    let answer!: (out: Outcome<string>) => void;
    const pending = cache.read<string>("thread", "request", display, () => new Promise(resolve => { answer = resolve; }));
    cache.invalidate("thread");
    answer(success("accepted"));
    expect(await pending).toEqual(success("accepted"));
    expect(budget.usage.peek().pinned).toBeGreaterThan(0);
    expect(cache.find("thread", "request")).toBeUndefined();
    display.close();
    expect(budget.usage.peek()).toEqual({ pinned: 0, used: 0 });
  });

  it("reopens a qualified request without a load and discards a fill overtaken by a hint", async () => {
    const budget = new RetainedBudget();
    let invalidate = () => {};
    const cache = new ReadCache(budget, (_, notify) => { invalidate = notify; return { close() {}, cool() {} }; });
    const first = new ReadLease();
    let calls = 0;
    const load = async () => { calls++; return success("fresh"); };
    await cache.read("thread", "first", first, load);
    first.close();
    const reopened = new ReadLease();
    expect(await cache.read("thread", "first", reopened, load)).toEqual(success("fresh"));
    expect(calls).toBe(1);
    let answer!: (out: Outcome<string>) => void;
    const pending = cache.read<string>("thread", "other", reopened, () => new Promise(resolve => { answer = resolve; }));
    invalidate();
    answer(success("outdated"));
    expect(await pending).toMatchObject({ ok: false, error: { kind: "cancelled" } });
    expect(await cache.read("thread", "first", reopened, load)).toEqual(success("fresh"));
    expect(calls).toBe(2);
    reopened.close();
  });
});

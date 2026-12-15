import { RetainedBudget } from "../src/retained-budget";
import { describe, expect, it } from "vitest";
import type { OpError, Outcome } from "../src/errors";
import type { Page } from "../src/protocol";
import { PageRun } from "../src/page-run";
import { ShellboyData } from "../src/store";
import { connected, FakeTransport, flush } from "./harness";

function fixture() {
  const t = new FakeTransport();
  const data = new ShellboyData({ ownerContext: { endpoint: "test" }, retainedBudget: new RetainedBudget(), connect: () => t });
  const open = () => { t.open(); t.push({ t: "hello", bridge_version: "0.1.0", owner: connected }); };
  data.start();
  return { t, data, open };
}

function readyData() { const f = fixture(); f.open(); return f.data; }

describe("PageRun continuation", () => {
  it("keeps the last accepted rows, header and completeness across refresh and failure", async () => {
    const pages = new PageRun<number, number>(readyData(), n => n, "bad cursor");
    type Result = Outcome<{ page: Page<number>; header?: number }>;
    const pending: ((result: Result) => void)[] = [];
    pages.observe(() => ({ close() {} }), () => new Promise(resolve => pending.push(resolve)));
    const accept = async (items: number[], next_cursor?: string) => {
      pending.shift()!({ ok: true, value: { page: { items, next_cursor }, header: items.length } });
      await flush();
    };
    try {
      expect(pages.state.value.complete).not.toBe(true);
      await accept([], "partial");
      expect(pages.state.value.complete).toBe(false);
      const refresh = pages.refresh();
      expect(pages.state.value.complete).toBe(false);
      await accept([]);
      await refresh;
      for (const rows of [[], [1]]) {
        const before = pages.state.value;
        expect(before.items).toEqual(rows);
        expect(before.complete).toBe(true);
        const reread = pages.refresh();
        expect(pages.state.value).toMatchObject({ items: rows, header: rows.length, complete: true, loading: true });
        pending.shift()!({ ok: false, error: { kind: "owner", code: "busy", message: "busy" } });
        await reread;
        expect(pages.state.value).toMatchObject({ items: rows, header: rows.length, complete: true, error: { code: "busy" } });
        void pages.refresh();
        await accept([1]);
      }
    } finally { pages.close(); }
    expect(pages.state.value.complete).not.toBe(true);
  });

  it("keeps rows admitted by exact edits after the paged rows until a continuation page reaches them", async () => {
    const firstPages: boolean[] = [];
    const pages = new PageRun<number>(readyData(), n => n, "bad cursor", (_, firstPage) => { firstPages.push(firstPage); });
    const pending: ((out: Outcome<{ page: Page<number> }>) => void)[] = [];
    pages.observe(() => ({ close() {} }), () => new Promise(resolve => pending.push(resolve)));
    const accept = async (items: number[], next_cursor?: string) => {
      pending.shift()!({ ok: true, value: { page: { items, next_cursor } } });
      await flush();
    };
    try {
      await accept([1, 2], "c1");
      pages.applyExact(items => [...items, 9]);
      expect(pages.state.value).toMatchObject({ items: [1, 2, 9], cursor: "c1", complete: false });
      void pages.more();
      await accept([3], "c2");
      expect(pages.state.value).toMatchObject({ items: [1, 2, 3, 9], cursor: "c2" });
      void pages.more();
      await accept([4, 9], "c3");
      expect(pages.state.value).toMatchObject({ items: [1, 2, 3, 4, 9], cursor: "c3" });
      void pages.more();
      await accept([4]);
      expect(pages.state.value).toMatchObject({ items: [1, 2, 3, 4, 9], cursor: "c3", error: { kind: "invalid_response" } });
      expect(firstPages).toEqual([true, false, false]);
    } finally { pages.close(); }
  });

  it("reclaims the retained charges for replaced, withdrawn and rebaselined exact rows", async () => {
    const data = readyData();
    const pages = new PageRun<{ id: string; text: string }>(data, row => row.id, "bad cursor");
    pages.observe(() => ({ close() {} }), async () => ({ ok: true, value: { page: { items: [] } } }));
    await flush();
    const used = () => data.retainedBudget.usage.peek().used;
    const baseline = used();
    try {
      expect(pages.applyExact(() => [{ id: "exact", text: "x".repeat(1000) }])).toBe(true);
      const added = used();
      expect(added).toBeGreaterThan(baseline);
      expect(pages.applyExact(() => [{ id: "exact", text: "short" }])).toBe(true);
      expect(used()).toBeLessThan(added);
      expect(pages.applyExact(() => [])).toBe(true);
      expect(used()).toBe(baseline);
      const refresh = pages.refresh();
      expect(pages.applyExact(() => [{ id: "during", text: "pending" }])).toBe(true);
      await refresh;
      expect(used()).toBe(baseline);
    } finally { pages.close(); }
  });

  it("uses retirement credits and keeps over-budget active rows until cooled eviction", async () => {
    const data = readyData();
    const pages = new PageRun<{ id: string; text: string }>(data, row => row.id, "bad cursor");
    let reads = 0;
    pages.observe(() => ({ close() {} }), async () => { reads++; return { ok: true, value: { page: { items: [] } } }; });
    await flush();
    const budget = data.retainedBudget;
    try {
      pages.applyExact(() => [{ id: "before", text: "x".repeat(1000) }]);
      const prior = budget.usage.peek().used;
      budget.setLimit(prior);
      pages.applyExact(() => [{ id: "after", text: "short" }]);
      expect(pages.state.value.items[0]?.text).toBe("short");
      expect(budget.usage.peek().used).toBeLessThan(prior);
      pages.applyExact(() => [{ id: "over", text: "y".repeat(2000) }]);
      expect(pages.state.value.items[0]?.id).toBe("over");
      expect(budget.usage.peek().used).toBeGreaterThan(prior);
      expect(reads).toBe(1);
      budget.setLimit(budget.usage.peek().used + 1024);
      pages.coolExact();
      expect(pages.state.value.items[0]?.id).toBe("over");
      budget.setLimit(0);
      expect(pages.state.value.loaded).toBe(false);
      expect(reads).toBe(1);
      await pages.refresh();
      expect(pages.state.value.loaded).toBe(true);
      expect(reads).toBe(2);
    } finally { pages.close(); }
  });

  it("serves a pending continuation on a successful read even with more hints queued", async () => {
    const pages = new PageRun<number>(readyData(), n => n, "bad cursor");
    let hint = () => {};
    const pending: { cursor?: string; resolve: (out: Outcome<{ page: Page<number> }>) => void }[] = [];
    pages.observe(notify => { hint = notify; return { close() {} }; }, cursor => new Promise(resolve => pending.push({ cursor, resolve })));
    const finish = (cursor: string | undefined, page: Page<number>) => {
      const read = pending.shift();
      expect(read).toBeDefined();
      expect(read!.cursor).toBe(cursor);
      read!.resolve({ ok: true, value: { page } });
    };
    try {
      finish(undefined, { items: [1], next_cursor: "old" });
      await flush();
      hint();
      const more = pages.more();
      hint();
      finish(undefined, { items: [2], next_cursor: "fresh" });
      await flush();
      hint();
      finish("fresh", { items: [3] });
      await more;
      expect(pages.state.value.items).toEqual([2, 3]);
      finish(undefined, { items: [4] });
      await flush();
      expect(pages.state.value.items).toEqual([4]);
    } finally { pages.close(); }
  });
  it.each(["failed continuation amid hints", "transport failure retains the cursor"] as const)("%s", async scenario => {
    const pages = new PageRun<number>(readyData(), n => n, "bad cursor");
    let hint = () => {};
    const pending: { cursor?: string; finish: (result: Outcome<{ page: Page<number> }>) => void }[] = [];
    pages.observe(notify => { hint = notify; return { close() {} }; }, cursor => new Promise(finish => pending.push({ cursor, finish })));
    const take = (cursor?: string) => {
      const read = pending.shift();
      expect(read).toBeDefined();
      expect(read?.cursor).toBe(cursor);
      return read!.finish;
    };
    const transport = { kind: "connection_lost", message: "Connection lost" } satisfies OpError;
    try {
      take()({ ok: true, value: { page: { items: [1], next_cursor: "retained" } } });
      await flush();
      hint();
      if (scenario === "failed continuation amid hints") {
        let completed = false;
        void pages.more().then(() => { completed = true; });
        hint();
        take()({ ok: false, error: transport });
        await flush();
        hint();
        take("retained")({ ok: false, error: transport });
        await flush();
        expect(completed).toBe(true);
        expect(pages.state.value).toMatchObject({ items: [1], cursor: "retained", error: transport });
        take()({ ok: false, error: transport });
        await flush();
      } else {
        take()({ ok: false, error: transport });
        await flush();
        expect(pages.state.value).toMatchObject({ items: [1], cursor: "retained", error: transport });
        const more = pages.more();
        take("retained")({ ok: true, value: { page: { items: [2] } } });
        await more;
        expect(pages.state.value).toMatchObject({ items: [1, 2], complete: true });
      }
    } finally { pages.close(); }
  });
  it("replays the full loaded prefix after more crosses 128 empty pages", async () => {
    const pages = new PageRun<number>(readyData(), n => n, "bad cursor");
    let hint = () => {};
    let reads = 0;
    pages.observe(notify => { hint = notify; return { close() {} }; }, async cursor => {
      ++reads;
      const index = Number(cursor ?? 0);
      return { ok: true, value: { page: index < 130 ? { items: [], next_cursor: String(index + 1) } : { items: [1] } } };
    });
    await flush();
    for (let i = 0; i < 129; i++) await pages.more();
    expect(pages.state.value).toMatchObject({ items: [], cursor: "130", complete: false });
    await pages.more();
    expect(pages.state.value).toMatchObject({ items: [1], complete: true });
    const beforeHint = reads;
    hint(); await flush(512);
    expect(reads - beforeHint).toBe(131);
    expect(pages.state.value).toMatchObject({ items: [1], cursor: undefined, loading: false, complete: true });
    pages.close();
  });
});

it("publishes unavailable with an accepted ordinary cut and revalidates on the same owner", async () => {
  const { t, data, open } = fixture();
  type Reply = (result: Outcome<{ page: Page<number> }>) => void;
  let next!: Reply;
  let accept!: () => void;
  const acceptance = () => new Promise<void>(resolve => { accept = resolve; });
  const pages = new PageRun<number>(data, n => n, "bad cursor", () => accept());
  pages.observe(data.threadContext("test-thread"), () => new Promise(resolve => { next = resolve; }));
  try {
    expect(pages.state.value).toMatchObject({ transportReady: false, emptyAllowed: false });
    open();
    const first = acceptance();
    next({ ok: true, value: { page: { items: [] } } });
    await first;
    expect(pages.state.value).toMatchObject({ transportReady: true, emptyAllowed: true });
    t.drop();
    expect(pages.state.value).toMatchObject({ loaded: true, transportReady: false, emptyAllowed: false });
    open();
    expect(pages.state.value).toMatchObject({ loaded: true, transportReady: true, loading: true, emptyAllowed: false });
    const revalidated = acceptance();
    next({ ok: true, value: { page: { items: [1] } } });
    await revalidated;
    expect(pages.state.value).toMatchObject({ items: [1], transportReady: true, emptyAllowed: false });
  } finally { pages.close(); data.stop(); }
});

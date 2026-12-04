import { RetainedBudget } from "../src/retained-budget";
import { describe, expect, it } from "vitest";
import type { OpError, Outcome } from "../src/errors";
import type { Page } from "../src/protocol";
import { PageRun } from "../src/page-run";
import { ShellboyData } from "../src/store";
import { FakeTransport, flush } from "./harness";

describe("PageRun continuation", () => {
  it("keeps the last accepted rows, header and completeness across refresh and failure", async () => {
    const pages = new PageRun<number, number>(new ShellboyData({ retainedBudget: new RetainedBudget(), transport: new FakeTransport() }), n => n, "bad cursor");
    type Result = Outcome<{ page: Page<number>; header?: number }>;
    const pending: ((result: Result) => void)[] = [];
    pages.observe(() => ({ close() {} }), () => new Promise(resolve => pending.push(resolve)));
    const accept = async (items: number[], next_cursor?: string) => {
      pending.shift()!({ ok: true, value: { page: { items, next_cursor }, header: items.length } });
      await flush();
    };
    try {
      expect(pages.state.value.displayComplete).not.toBe(true);
      await accept([], "partial");
      expect(pages.state.value.displayComplete).toBe(false);
      const refresh = pages.refresh();
      expect(pages.state.value.displayComplete).toBe(false);
      await accept([]);
      await refresh;
      for (const rows of [[], [1]]) {
        const before = pages.state.value;
        expect(before.items).toEqual(rows);
        expect(before.displayComplete).toBe(true);
        const reread = pages.refresh();
        expect(pages.state.value).toMatchObject({ items: rows, header: rows.length, displayComplete: true, loading: true });
        expect(pages.settledComplete.value).toBe(false);
        pending.shift()!({ ok: false, error: { kind: "owner", code: "busy", message: "busy" } });
        await reread;
        expect(pages.state.value).toMatchObject({ items: rows, header: rows.length, displayComplete: true, error: { code: "busy" } });
        void pages.refresh();
        await accept([1]);
      }
    } finally { pages.close(); }
    expect(pages.state.value.displayComplete).not.toBe(true);
  });

  it("serves a pending continuation on a successful read even with more hints queued", async () => {
    const pages = new PageRun<number>(new ShellboyData({ retainedBudget: new RetainedBudget(), transport: new FakeTransport() }), n => n, "bad cursor");
    let hint = () => {};
    const pending: { cursor?: string; resolve: (out: Outcome<{ page: Page<number> }>) => void }[] = [];
    pages.observe(notify => { hint = notify; return { close() {} }; }, cursor => new Promise(resolve => pending.push({ cursor, resolve })));
    expect(pages.settledComplete.value).toBe(false);
    const finish = (cursor: string | undefined, page: Page<number>) => {
      const read = pending.shift();
      expect(read).toBeDefined();
      expect(read!.cursor).toBe(cursor);
      read!.resolve({ ok: true, value: { page } });
    };
    try {
      finish(undefined, { items: [1], next_cursor: "old" });
      await flush();
      expect(pages.settledComplete.value).toBe(false);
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
    const pages = new PageRun<number>(new ShellboyData({ retainedBudget: new RetainedBudget(), transport: new FakeTransport() }), n => n, "bad cursor");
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
              expect(pages.settledComplete.value).toBe(false);
        const more = pages.more();
        take("retained")({ ok: true, value: { page: { items: [2] } } });
        await more;
        expect(pages.state.value).toMatchObject({ items: [1, 2], complete: true });
      }
    } finally { pages.close(); }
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

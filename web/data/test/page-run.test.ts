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
  const open = () => { t.open(); t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.1.0", owner: connected }); };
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
    expect(pages.state.value).toMatchObject({ loaded: true, transportReady: true, loading: true, emptyAllowed: true });
    const revalidated = acceptance();
    next({ ok: true, value: { page: { items: [1] } } });
    await revalidated;
    expect(pages.state.value).toMatchObject({ items: [1], transportReady: true, emptyAllowed: false });
  } finally { pages.close(); data.stop(); }
});

// Studio issues 590, 603: a run keeps its cut over a replaced instance until the new read replaces it.
describe("a run over a replaced instance", () => {
  type Reply = (result: Outcome<{ page: Page<number> }>) => void;
  const replace = (t: FakeTransport) => t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { protocol_version: 5, instance_id: "successor", capabilities: [] } } });
  function owned() {
    const { t, data, open } = fixture();
    open();
    const replies: Reply[] = [];
    const cursors: (string | undefined)[] = [];
    const published: (readonly number[])[] = [];
    const pages = new PageRun<number>(data, n => n, "bad cursor");
    const stop = pages.state.subscribe(state => { published.push(state.items); });
    pages.observeOwner(() => ({ close() {} }), cursor => { cursors.push(cursor); return new Promise(resolve => replies.push(resolve)); });
    const answer = async (items: number[], next_cursor?: string) => { replies.shift()!({ ok: true, value: { page: { items, next_cursor } } }); await flush(); };
    return { t, data, pages, replies, cursors, published, answer, done: () => { stop(); pages.close(); data.stop(); } };
  }

  it("keeps the cut, stale, then swaps it whole for the new instance's page; a row answered meanwhile goes with the swap", async () => {
    const f = owned();
    try {
      await f.answer([1, 2, 3]);
      const before = f.published.length;
      replace(f.t);
      await flush();
      expect(f.pages.state.value).toMatchObject({ items: [1, 2, 3], stale: true, loading: true });
      // Question 2 was answered while the owner was down.
      await f.answer([1, 3]);
      expect(f.pages.state.value).toMatchObject({ items: [1, 3], stale: false, loading: false });
      // The rows and any count read from them are one cut at every step: the old one whole, then the new one whole.
      expect(f.published.slice(before).every(items => [[1, 2, 3], [1, 3]].some(cut => cut.join() === items.join()))).toBe(true);
    } finally { f.done(); }
  });

  it("empties at once when the owner is denied", async () => {
    const f = owned();
    try {
      await f.answer([1]);
      f.pages.deny();
      expect(f.pages.state.value).toMatchObject({ items: [], signInNeeded: true });
    } finally { f.done(); }
  });

  it("asks More of a stale cut with its own cursor and takes the owner's cursor_expired", async () => {
    const f = owned();
    try {
      await f.answer([1], "old");
      replace(f.t);
      await flush();
      f.replies.shift()!({ ok: false, error: { kind: "owner", code: "busy", message: "busy" } });
      await flush();
      expect(f.pages.state.value).toMatchObject({ items: [1], stale: true, cursor: "old" });
      const more = f.pages.more();
      await flush();
      expect(f.cursors.at(-1)).toBe("old");
      f.replies.shift()!({ ok: false, error: { kind: "owner", code: "cursor_expired", message: "expired" } });
      await more;
      expect(f.pages.state.value).toMatchObject({ items: [1], error: { code: "cursor_expired" } });
      expect(f.pages.state.value.cursor).toBeUndefined();
    } finally { f.done(); }
  });

  it("keeps a cut unconfirmed through a More accepted after a failed first page; only a first page confirms it", async () => {
    const f = owned();
    try {
      await f.answer([1], "old");
      replace(f.t);
      await flush();
      f.replies.shift()!({ ok: false, error: { kind: "owner", code: "busy", message: "busy" } });
      await flush();
      // A list cursor is not tied to an instance, so More can succeed; its rows join the unconfirmed cut.
      const more = f.pages.more();
      await flush();
      await f.answer([2]);
      await more;
      expect(f.pages.state.value).toMatchObject({ items: [1, 2], stale: true });
      void f.pages.refresh();
      await flush();
      await f.answer([1, 2]);
      expect(f.pages.state.value).toMatchObject({ items: [1, 2], stale: false });
    } finally { f.done(); }
  });

  // Studio issue 603: the same rule holds for every run, Thread-scoped ones included; another data directory empties it.
  it.each(["observe", "share"] as const)("keeps a Thread run's cut over a replaced instance and empties it for another data directory: %s", async how => {
    const { t, data, open } = fixture();
    open();
    let reply!: Reply;
    const context = { owner: data.ownerContext, threadId: "t1" };
    const pages = new PageRun<number>(data, n => n, "bad cursor");
    const load = () => new Promise<Outcome<{ page: Page<number> }>>(resolve => { reply = resolve; });
    const release = how === "share" ? pages.share(context, load) : pages.observe(context, load);
    try {
      reply({ ok: true, value: { page: { items: [1] } } });
      await flush();
      replace(t);
      await flush();
      expect(pages.state.value).toMatchObject({ items: [1], stale: true });
      reply({ ok: true, value: { page: { items: [1, 2] } } });
      await flush();
      expect(pages.state.value).toMatchObject({ items: [1, 2], stale: false });
      t.drop(); t.open(); t.push({ t: "hello", bridge_version: "0.1.0", data_dir: "/other", enrolled_owner: null, owner: { state: "connected", info: { protocol_version: 5, instance_id: "elsewhere", capabilities: [] } } });
      await flush();
      expect(pages.state.value.items).toEqual([]);
    } finally { release(); data.stop(); }
  });
});

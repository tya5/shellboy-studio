import { describe, expect, it } from "vitest";
import { signalArrival } from "../../test-support/signal-arrival";
import { HumanInbox } from "../src/human-inbox";
import type { Outcome } from "../src/errors";
import type { Cancel } from "../src/operations";
import type { Page } from "../src/protocol";
import { PageRun, pageContinuationBlock } from "../src/page-run";
import { RetainedBudget } from "../src/retained-budget";
import { ShellboyData } from "../src/store";
import { connected, FakeTransport, flush, summary, type CallFrame } from "./harness";

// Studio #668: a kept list over owner changes. A move drops the cut before anything is asked; a return asks the wanted
// read once, with or without a seen disconnect; a late reply starts nothing; a refusal is not asked again; an
// unconfirmed cut is shown and gives no authority, also not for More. Waits end on the reader's own publication or the
// sent call; a bare tick wait only shows that nothing more happens.
type Reply = Outcome<{ page: Page<number> }>;
const other = { state: "connected" as const, info: { protocol_version: 5, instance_id: "i2", capabilities: [] } };

function keptList() {
  const t = new FakeTransport();
  const data = new ShellboyData({ ownerContext: { endpoint: "test" }, retainedBudget: new RetainedBudget(), connect: () => t });
  const hello = (dataDir = "/a", owner = connected) => t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.1.0", data_dir: dataDir, owner });
  data.start();
  t.open(); hello();
  const pages = new PageRun<number>(data, n => n, "bad cursor");
  // `answer` ends when the run publishes the reply's outcome; `late` answers a read the run no longer waits for.
  const published = () => { const before = pages.state.peek(); return signalArrival(() => pages.state.value !== before ? true : undefined); };
  const loads: { cancel: Cancel; answer: (reply: Reply) => Promise<void>; late: (reply: Reply) => Promise<void> }[] = [];
  pages.observe(() => ({ close() {} }), (_cursor, cancel) => new Promise<Reply>(resolve => {
    loads.push({
      cancel,
      answer: async reply => { const next = published(); try { resolve(reply); await next.promise; } finally { next.dispose(); } },
      late: async reply => { resolve(reply); await flush(); },
    });
  }), { keep: true });
  const accept = (items: number[], next_cursor?: string) => loads.at(-1)!.answer({ ok: true, value: { page: { items, next_cursor } } });
  return { t, data, hello, loads, pages, accept, state: () => pages.state.value };
}

describe("kept list over owner changes (Studio #668)", () => {
  it("drops the old directory's rows before the new directory is read", async () => {
    const f = keptList();
    try {
      await f.accept([1]);
      f.hello("/b");
      expect(f.state()).toMatchObject({ items: [], loaded: false, loading: true });
      expect(f.loads).toHaveLength(2);
      await f.accept([2]);
      expect(f.state()).toMatchObject({ items: [2], stale: false });
    } finally { f.pages.close(); }
  });

  it("asks an open read once after a return to the same instance, with and without a seen disconnect", async () => {
    const f = keptList();
    try {
      await f.accept([1]);
      f.t.drop(); f.t.open(); f.hello();
      expect(f.loads).toHaveLength(2);
      expect(f.state()).toMatchObject({ items: [1], stale: false });
      await f.accept([1, 2]);
      // The same instance announces itself again without a disconnect while a read is open: that read is asked again once.
      void f.pages.refresh();
      expect(f.loads).toHaveLength(3);
      f.hello();
      expect(f.loads[2]!.cancel.cancelled).toBe(true);
      expect(f.loads).toHaveLength(4);
      await f.accept([1, 2, 3]);
      expect(f.state().items).toEqual([1, 2, 3]);
      // With no read open, the announcement asks nothing; the accepted cut stays.
      f.hello();
      await flush();
      expect(f.loads).toHaveLength(4);
    } finally { f.pages.close(); }
  });

  it("retires the read in flight at a return: its late reply is not shown and starts nothing", async () => {
    const f = keptList();
    try {
      const first = f.loads[0]!;
      f.hello();
      expect(first.cancel.cancelled).toBe(true);
      expect(f.loads).toHaveLength(2);
      expect(f.state()).toMatchObject({ loaded: false, loading: true });
      await first.late({ ok: true, value: { page: { items: [9] } } });
      expect(f.state()).toMatchObject({ items: [], loading: true });
      expect(f.loads).toHaveLength(2);
      await f.accept([1]);
      expect(f.state().items).toEqual([1]);
    } finally { f.pages.close(); }
  });

  it("keeps the first Reading while a cancelled reply leaves the demand open, and asks at the next return", async () => {
    const f = keptList();
    try {
      await f.loads[0]!.answer({ ok: false, error: { kind: "cancelled", diagnosticText: "Read session retired" } });
      expect(f.state()).toMatchObject({ loaded: false, loading: true });
      expect(f.loads).toHaveLength(1);
      f.hello();
      expect(f.loads).toHaveLength(2);
      await f.accept([1]);
      expect(f.state()).toMatchObject({ items: [1], loading: false });
    } finally { f.pages.close(); }
  });

  it("does not ask a refused read again by itself", async () => {
    const f = keptList();
    try {
      await f.accept([1]);
      f.t.drop(); f.t.open(); f.hello();
      await f.loads[1]!.answer({ ok: false, error: { kind: "owner", code: "invalid_state", diagnosticText: "refused" } });
      expect(f.state()).toMatchObject({ items: [1], error: { code: "invalid_state" }, loading: false });
      // Neither time nor another announcement of the same instance asks it again; Retry is the person's.
      f.hello();
      await flush();
      expect(f.loads).toHaveLength(2);
    } finally { f.pages.close(); }
  });

  it("shows a new instance's kept cut unconfirmed and refuses More on it until the new instance confirms it", async () => {
    const f = keptList();
    try {
      await f.accept([1], "old-cursor");
      f.t.push({ t: "owner", event: "restarted", owner: other });
      expect(f.state()).toMatchObject({ items: [1], stale: true });
      expect(f.loads).toHaveLength(2);
      // More pressed while the confirming read runs waits for it; that read fails, so More is refused.
      expect(pageContinuationBlock(f.state())).toBeUndefined();
      void f.pages.more();
      await f.loads[1]!.answer({ ok: false, error: { kind: "owner", code: "invalid_state", diagnosticText: "refused" } });
      expect(f.state()).toMatchObject({ items: [1], stale: true, cursor: "old-cursor" });
      // The control shows the same answer the lifecycle gives the request: unavailable, never a press that does nothing.
      expect(pageContinuationBlock(f.state())).toBe("unavailable");
      await f.pages.more();
      expect(f.loads).toHaveLength(2);
      // Retry of the section confirms the cut; More is the person's again.
      const retry = f.pages.refresh();
      await f.accept([1], "new-cursor");
      await retry;
      expect(f.state()).toMatchObject({ stale: false, cursor: "new-cursor" });
      expect(pageContinuationBlock(f.state())).toBeUndefined();
      void f.pages.more();
      expect(f.loads).toHaveLength(4);
    } finally { f.pages.close(); }
  });
});

describe("the awaiting list (kept, owner-wide) on the real store (Studio #668)", () => {
  function awaitingList() {
    const t = new FakeTransport();
    const data = new ShellboyData({ ownerContext: { endpoint: "test" }, retainedBudget: new RetainedBudget(), connect: () => t });
    const hello = (dataDir = "/a") => t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.1.0", data_dir: dataDir, owner: connected });
    const read = () => t.request("thread.list", call => (call.args as { awaiting?: string }).awaiting === "human");
    data.start(); t.open(); hello();
    const first = read();
    const demand = data.trackAwaitingHuman();
    const reads = () => t.calls().filter(call => call.command === "thread.list" && (call.args as { awaiting?: string }).awaiting === "human");
    const shown = () => data.awaitingHuman.state.value.items.map(row => row.thread_id);
    const reply = (call: CallFrame, ids: string[]) => t.ok(call.id, { items: ids.map(id => summary(id, { awaiting_named_count: 1 })) });
    const answer = async (call: CallFrame, ...ids: string[]) => {
      const arrived = signalArrival(() => shown().join() === ids.join() && !data.awaitingHuman.state.value.loading ? true : undefined);
      try { reply(call, ids); await arrived.promise; } finally { arrived.dispose(); }
    };
    return { t, data, hello, read, first, reads, reply, answer, shown, close: () => { demand.close(); data.stop(); } };
  }

  it("asks once when the same instance announces itself again while a read is in flight; the retired reply shows nothing", async () => {
    const f = awaitingList();
    try {
      const first = await f.first;
      const again = f.read();
      f.hello();
      const second = await again;
      f.reply(first, ["old"]);
      await flush();
      expect(f.shown()).toEqual([]);
      await f.answer(second, "a");
      await flush();
      expect(f.reads()).toHaveLength(2);
    } finally { f.close(); }
  });

  it("drops the rows of the old directory at the move, before the new directory answers", async () => {
    const f = awaitingList();
    try {
      await f.answer(await f.first, "a");
      const next = f.read();
      f.hello("/b");
      expect(f.shown()).toEqual([]);
      const second = await next;
      expect(f.reads()).toHaveLength(2);
      await f.answer(second, "b");
    } finally { f.close(); }
  });
});

describe("the Inbox (a run bound again by its owner) at a resync (Studio #668)", () => {
  const fenced = { ...connected, info: { ...(connected.state === "connected" ? connected.info : {}), capabilities: ["events.named_request_fence"] } } as typeof connected;
  const human = (id: string) => ({ message_id: id, thread_id: "a", asked_by: "a", sender: { kind: "model", thread_id: "a" }, recipient: { kind: "name", name: "human" }, excerpt: `Question ${id}`, created_at: "2026-01-01T00:00:00Z" });
  function inbox() {
    const t = new FakeTransport();
    // The questions' Thread names are not under test: their by-ID rows are answered empty.
    t.onCall = c => { if (c.command === "thread.list" && (c.args as { thread_ids?: string[] }).thread_ids) queueMicrotask(() => { if (t.handlers) t.ok(c.id, { items: [] }); }); };
    const data = new ShellboyData({ ownerContext: { endpoint: "test" }, retainedBudget: new RetainedBudget(), connect: () => t });
    const view = new HumanInbox(data); const unobserve = view.observe();
    const read = () => t.request("message.list", () => true);
    const first = read();
    data.start(); t.open();
    t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.1.0", data_dir: "/a", owner: fenced });
    const answer = async (call: CallFrame, ...ids: string[]) => {
      const arrived = signalArrival(() => view.items.value.map(item => item.id).join() === ids.join() && !view.loading.value ? true : undefined);
      try { t.ok(call.id, { items: ids.map(human) }); await arrived.promise; } finally { arrived.dispose(); }
    };
    return { t, view, read, first, answer, reads: () => t.calls("message.list"), close: () => { unobserve(); view.close(); data.stop(); } };
  }

  it("asks the first page once more at a resync while it is in flight, and ends Reading with that reply", async () => {
    const f = inbox();
    try {
      const first = await f.first;
      expect(f.view.loading.value).toBe(true);
      const again = f.read();
      f.t.push({ t: "resync" });
      const second = await again;
      // The retired reply settles nothing: Reading stays until the read the resync asked answers.
      f.t.ok(first.id, { items: [human("old")] });
      await flush();
      expect(f.view.items.value).toEqual([]);
      expect(f.view.loading.value).toBe(true);
      await f.answer(second, "h");
      await flush();
      expect(f.reads()).toHaveLength(2);
    } finally { f.close(); }
  });

  it("reads a shown page again once at a resync and keeps its rows until the reply", async () => {
    const f = inbox();
    try {
      await f.answer(await f.first, "h");
      const again = f.read();
      f.t.push({ t: "resync" });
      const second = await again;
      expect(f.view.items.value.map(item => item.id)).toEqual(["h"]);
      await f.answer(second, "h", "i");
      await flush();
      expect(f.reads()).toHaveLength(2);
    } finally { f.close(); }
  });
});

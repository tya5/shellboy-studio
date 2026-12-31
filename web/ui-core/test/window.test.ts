import { givenAnswerFact } from "../../data/src/typed-answer";
import { givenAnswerAdmission } from "../src/given-answer";
import { translator } from "../src/i18n";
import { signalArrival } from "../../test-support/signal-arrival";
import { DEFAULT_RETAINED_BYTES } from "../../data/src/retained-budget";
import { describe, expect, it } from "vitest";
import { correctedScrollTop, savedReadingPlace, READS_IN_FLIGHT, WINDOW_NODES } from "../src/window";
import { rig, type Rig } from "./window-owner";
import { flush } from "../../data/test/harness";

const VIEW = 600;
const args = (c: { args?: unknown }) => c.args as Record<string, number | string | undefined>;
function paint(r: Rig): void {
  const range = r.w.renderRange();
  if (range) r.w.measure(Array.from({ length: range.last - range.first + 1 }, (_, i) =>
    [range.first + i, r.w.itemAt(range.first + i)?.kind === "event" ? 0 : 40] as [number, number]));
}
async function open(total = 1000): Promise<Rig> {
  const r = await rig(total);
  await r.settle();
  paint(r);
  return r;
}
async function older(r: Rig): Promise<void> {
  r.w.view(0, VIEW, false);
  r.pause();
  await r.settle();
  paint(r);
}
const close = (r: Rig) => { r.w.dispose(); r.data.stop(); };

describe("opening and measured coordinates", () => {
  it("reads only the tail, never history.list, without allocating by the full total", async () => {
    const r = await open(1_000_000_000_000);
    expect(r.calls()).toHaveLength(1);
    expect(args(r.calls()[0]!)).toMatchObject({ before: WINDOW_NODES - 1, after: 0 });
    expect(r.t.calls("history.list")).toHaveLength(0);
    expect(r.w.renderRange()).toEqual({ first: 999_999_999_900, last: 999_999_999_999 });
    expect(r.w.measurementsHeld).toBeLessThanOrEqual(WINDOW_NODES);
    expect(r.w.offsetOf(999_999_999_900)).toBe(0);
    expect(r.w.status.value).toBe("ready");
    close(r);
  });
  it("does not use unmeasured or unheld rows in offsets", async () => {
    const r = await rig(1000);
    await r.settle();
    r.w.measure([[900, 40], [0, 999], [999, Number.NaN], [950, -1]]);
    expect(r.w.offsetOf(900)).toBe(0);
    expect(r.w.offsetOf(901)).toBe(40);
    expect(r.w.totalHeight()).toBe(40);
    close(r);
  });
  it("a current-owner hint invalidates only the positional reader", async () => {
    const r = await open(10);
    let lastTick = r.handle.historyTick.peek();
    const stopHint = r.handle.historyTick.subscribe((tick) => {
      if (tick === lastTick) return;
      lastTick = tick;
      r.w.changed();
    });
    r.t.push({ t: "changed", config_changed: false, thread_ids: ["t"], list: false });
    await r.settle();
    stopHint();
    expect(r.t.calls("history.window").length).toBeGreaterThan(1);
    expect(r.t.calls("history.list")).toHaveLength(0);
    expect(r.handle.historyTick.value).toBeGreaterThan(0);
    close(r);
  });
});

describe("bounded loaded edges", () => {
  it("holds at an unloaded edge during a fling, then requests only its adjacent window", async () => {
    const r = await open(100_000);
    const mark = r.calls().length;
    for (let i = 0; i < 50; i++) r.w.view(0, VIEW, false);
    expect(r.since(mark)).toHaveLength(0);
    expect(r.w.renderRange()).toEqual({ first: 99_900, last: 99_999 });
    r.pause();
    await r.settle();
    expect(r.since(mark).map((c) => args(c).ordinal)).toEqual([99_800]);
    expect(r.w.renderRange()).toEqual({ first: 99_800, last: 99_999 });
    close(r);
  });
  it("bounds in-flight reads and cancels a departed edge, dropping its late reply", async () => {
    const r = await open(100_000);
    r.w.view(0, VIEW, false); r.pause(); await flush();
    const sent = r.calls().at(-1)!;
    expect(args(sent).ordinal).toBe(99_800);
    expect(r.w.readsInFlight).toBeGreaterThan(0);
    expect(r.w.readsInFlight).toBeLessThanOrEqual(READS_IN_FLIGHT);
    r.w.view(2000, VIEW, false);
    expect(r.t.cancels()).toContain(sent.id);
    expect(r.w.readsInFlight).toBe(0);
    r.owner.answered.add(sent.id);
    const response = r.owner.answer(sent);
    if (response.ok) r.t.ok(sent.id, response.result);
    await flush();
    expect(r.w.isLoaded(99_800)).toBe(false);
    close(r);
  });
  it("evicts cold rows and their measurements during sustained bidirectional reading", async () => {
    const r = await open(10_000);
    const budget = r.data.retainedBudget;

    for (let k = 0; k < 20; k++) {
      await older(r);
      budget.setLimit(budget.usage.peek().pinned);
      budget.setLimit(DEFAULT_RETAINED_BYTES);
      expect(r.w.measurementsHeld).toBeLessThanOrEqual(r.w.windowsHeld * WINDOW_NODES);
    }
    const olderRange = r.w.renderRange()!;
    expect(olderRange.first).toBeLessThan(9_000);
    expect(r.w.isLoaded(9_999)).toBe(false);
    for (let k = 0; k < 5; k++) {
      r.w.view(r.w.totalHeight() - VIEW, VIEW, true); r.pause(); await r.settle(); paint(r);
      expect(r.w.following.value).toBe(false);
      budget.setLimit(budget.usage.peek().pinned);
      budget.setLimit(DEFAULT_RETAINED_BYTES);
    }
    expect(r.w.renderRange()!.last).toBeGreaterThan(olderRange.last);
    close(r);
  });
  it("publishes the first answer in words after its bucket evicts while a second answer waits", async () => {
    const schema = { type: "object", properties: { food: { type: "string", title: "Lunch" } } };
    let questionAsked!: (id: string) => void, settleQuestion!: (schema: unknown) => void;
    const asked = new Promise<string>(resolve => { questionAsked = resolve; });
    const pending = new Promise<unknown>(resolve => { settleQuestion = resolve; });
    const answerAdmission = givenAnswerAdmission(() => "en", () => translator("en"), async id => {
      if (id === "first-question") return schema;
      questionAsked(id);
      return pending;
    });
    const r = await rig(310, { answerAdmission, decorate: (ordinal, row) => ordinal === 309 || ordinal === 310 ? {
      ...row, kind: "user", items: [{ kind: "text", item_identity: `text-${ordinal}`, text_complete: true, text: '{"food":"Pizza"}' }],
      provenance: { message: { expect_reply: false, reply_to: ordinal === 309 ? "first-question" : "second-question", reply_action: "accept" } },
    } : row });
    try {
      const publishedWords = (ordinal: number, rows = r.w.acceptedView.current.rows) => {
        const fact = rows.find(row => row.selection?.ordinal === ordinal)?.[givenAnswerFact];
        return fact?.kind === "words" && Array.isArray(fact.words) ? fact.words.map(field => `${field.label}: ${field.values.join(", ")}`).join(" ") : undefined;
      };
      const firstFrame = signalArrival(() => publishedWords(309));
      await r.settle(() => publishedWords(309) !== undefined);
      expect(await firstFrame.promise).toBe("Lunch: Pizza");
      paint(r);
      await older(r); await older(r); await older(r);
      r.w.view(r.w.totalHeight() - VIEW, VIEW, true);
      expect(r.w.following.peek()).toBe(true);
      // A tail append can extend the same selected path revision.
      r.owner.total++;
      const request = r.t.request("history.window", call => args(call).expect_node_id === r.owner.nodeId(309));
      r.w.changed();
      const call = await request;
      r.owner.answered.add(call.id);
      const response = r.owner.answer(call);
      if (!response.ok) throw new Error("Expected the appended History page");
      r.t.ok(call.id, response.result);
      expect(await asked).toBe("second-question");
      r.w.view(0, VIEW, false);
      const budget = r.data.retainedBudget;
      budget.setLimit(budget.usage.peek().pinned);
      budget.setLimit(DEFAULT_RETAINED_BYTES);
      expect(r.w.isLoaded(309)).toBe(false);
      const installed = signalArrival(() => r.w.acceptedView.current.total === 311 ? true : undefined);
      settleQuestion(schema);
      await installed.promise;
      // Select the newly loaded tail from the public viewport, without another owner reply.
      r.w.view(0, VIEW, true, { ordinal: 310, totalHeight: r.w.totalHeight(), previousFollowing: false });
      expect(publishedWords(309, r.w.rangeItems())).toBe("Lunch: Pizza");
      expect(publishedWords(310, r.w.rangeItems())).toBe("Lunch: Pizza");
    } finally { close(r); }
  });
  it("never walks older pages automatically when the loaded content fits", async () => {
    const r = await open(100_000);
    for (let i = 0; i < 30; i++) { r.w.view(0, VIEW, true); r.pause(); await r.settle(); }
    expect(r.calls()).toHaveLength(1);
    r.w.requestOlder(); await r.settle();
    expect(r.calls()).toHaveLength(2);
    expect(r.w.following.value).toBe(true);
    close(r);
  });
  it("does not redraw for a pixel-only move within the same loaded run", async () => {
    const r = await open();
    r.w.view(800, VIEW, false);
    const version = r.w.version.value;
    r.w.view(840, VIEW, false);
    expect(r.w.version.value).toBe(version);
    close(r);
  });
  it("notifies and switches the rendered run when jumping from a detached run to an evicted tail", async () => {
    const r = await open(10_000);
    const budget = r.data.retainedBudget;
    for (let k = 0; k < 20; k++) {
      await older(r);
      budget.setLimit(budget.usage.peek().pinned);
      budget.setLimit(DEFAULT_RETAINED_BYTES);
    }
    expect(r.w.renderRange()!.last).toBeLessThan(9999);
    expect(r.w.isLoaded(9999)).toBe(false);
    budget.setLimit(64 * 1024 * 1024);
    const version = r.w.version.value;
    r.w.view(0, VIEW, false); // an old edge timer must not outlive explicit navigation
    r.w.jumpToEnd(); r.pause(); await r.settle();
    expect(r.w.renderRange()).toEqual({ first: 9900, last: 9999 });
    expect(r.w.rangeItems().at(-1)?.node_id).toBe("n0-9999");
    expect(r.w.version.value).toBeGreaterThan(version);
    close(r);
  });
});

describe("keeping position", () => {
  it("corrects only the measured change above the anchor", () => {
    expect(correctedScrollTop(1000, 500, 620)).toBe(1120);
    expect(correctedScrollTop(1000, 500, 500)).toBe(1000);
    expect(correctedScrollTop(1000, 500, 450)).toBe(950);
  });
  it("preserves a detached node and its offset through prepend and above/below measurements", async () => {
    const r = await open();
    r.w.view(405, VIEW, false);
    const anchor = r.w.anchor(405);
    expect(anchor.nodeId).toBeDefined();
    r.w.takeScroll();
    r.w.measure([[950, 500]]);
    expect(r.w.takeScroll()).toBeUndefined();
    r.w.measure([[905, 80]]);
    expect(r.w.takeScroll()).toBe(445);
    expect(r.w.anchor(r.w.scrollTop)).toEqual(anchor);
    r.w.view(r.w.scrollTop, VIEW, false); r.pause(); await r.settle(); paint(r);
    expect(r.w.anchor(r.w.scrollTop)).toEqual(anchor);
    expect(r.w.following.value).toBe(false);
    close(r);
  });
  it("preserves the row below the caption when prepending at scrollTop zero", async () => {
    const r = await open();
    r.w.view(-102, VIEW, false);
    const anchor = r.w.anchor(-102);
    r.pause(); await r.settle(); paint(r);
    expect(r.w.offsetOf(anchor.ordinal) - r.w.scrollTop).toBe(102);
    close(r);
  });
  it("returns to the same node and offset when a previous return was closed before its reply", async () => {
    const r = await rig(500);
    let interrupted: Rig["w"] | undefined, restored: Rig["w"] | undefined;
    const answer = (call: Awaited<ReturnType<typeof r.t.request>>) => {
      const out = r.owner.answer(call);
      if (!out.ok) throw new Error(`Unable to answer the anchor request: ${out.code}`);
      r.t.ok(call.id, out.result);
    };
    try {
      const initial = signalArrival(() => r.w.acceptedView.current.rows.length ? true : undefined);
      try {
        answer(r.calls()[0] ?? await r.t.request("history.window", call => args(call).ordinal === undefined));
        await initial.promise;
      } finally { initial.dispose(); }
      paint(r);
      r.w.view(205, VIEW, false);
      const anchor = r.w.anchor(205);
      r.w.dispose();
      r.data.reads.invalidate(r.handle.threadId);
      const anchorRead = () => r.t.request("history.window", call => args(call).expect_node_id === anchor.nodeId);
      const first = anchorRead();
      interrupted = r.reopen();
      const held = await first;
      interrupted.dispose();
      const next = anchorRead();
      restored = r.reopen();
      const current = restored;
      const published = signalArrival(() => current.acceptedView.current.rows.some(row => row.node_id === anchor.nodeId) ? true : undefined);
      try {
        const resumed = await next;
        answer(held);
        answer(resumed);
        await published.promise;
      } finally { published.dispose(); }
      paint({ ...r, w: current });
      expect(current.anchor(current.scrollTop)).toEqual(anchor);
    } finally { interrupted?.dispose(); restored?.dispose(); close(r); }
  });
  it("shows the changed path at the nearest surviving ordinal when a saved node is gone", async () => {
    const r = await rig(500);
    let restored: Rig["w"] | undefined;
    const reply = (call: Awaited<ReturnType<typeof r.t.request>>) => {
      const out = r.owner.answer(call);
      if (out.ok) r.t.ok(call.id, out.result);
      else r.t.ownerError(call.id, out.code, out.code, out.details);
    };
    try {
      const loaded = signalArrival(() => r.w.acceptedView.current.rows.length ? true : undefined);
      try {
        reply(r.calls()[0] ?? await r.t.request("history.window", call => args(call).ordinal === undefined));
        await loaded.promise;
      } finally { loaded.dispose(); }
      paint(r);
      r.w.view(205, VIEW, false);
      const anchor = r.w.anchor(205);
      expect(anchor.ordinal).toBeLessThan(450);
      r.w.dispose();
      r.data.reads.invalidate(r.handle.threadId);
      r.owner.rewrite(490);

      const oldOrdinal = r.t.request("history.window", call => args(call).expect_node_id === anchor.nodeId);
      const oldNode = r.t.request("history.window", call => args(call).node_id === anchor.nodeId);
      const replacement = r.t.request("history.window", call => args(call).ordinal === anchor.ordinal && args(call).expect_node_id === undefined);
      const current = restored = r.reopen();
      const changed = signalArrival(() => current.pathChanged.value && current.acceptedView.current.rows.some(row => row.node_id === r.owner.nodeId(anchor.ordinal)) ? true : undefined);
      try {
        reply(await oldOrdinal);
        reply(await oldNode);
        reply(await replacement);
        await changed.promise;
      } finally { changed.dispose(); }
      paint({ ...r, w: current });
      expect(current.following.value).toBe(false);
      expect(current.anchor(current.scrollTop)).toMatchObject({ ordinal: anchor.ordinal, nodeId: r.owner.nodeId(anchor.ordinal) });
    } finally { restored?.dispose(); close(r); }
  });
  it.each(["ordinal restore", "anchor recovery"])("restores an evicted parked viewport after a hint during %s", async (phase) => {
    const r = await open(500);
    await older(r);
    r.w.view(200, VIEW, false);
    const anchor = r.w.anchor(200);
    const anchorKind = r.w.itemAt(anchor.ordinal)!.kind;
    const budget = r.data.retainedBudget;
    r.w.dispose();
    // Keep the small locator resident while evicting the unpinned payload.
    const release = savedReadingPlace(r.handle.readCache, r.handle.threadId)!.pin();
    budget.setLimit(budget.usage.peek().pinned);
    budget.setLimit(DEFAULT_RETAINED_BYTES);
    release();
    const mark = r.calls().length;
    const restored = r.reopen();
    const initialTick = r.handle.historyTick.peek();
    const stop = r.handle.historyTick.subscribe(tick => { if (tick !== initialTick) restored.changed(); });
    await flush();
    let [held] = r.since(mark);
    expect(args(held!)).toMatchObject({ ordinal: anchor.ordinal });
    let moved = anchor.ordinal;
    if (phase === "anchor recovery") {
      const answer = r.owner.answer.bind(r.owner);
      r.owner.decorate = (ordinal, item) => ordinal === moved ? { ...item, node_id: anchor.nodeId, kind: anchorKind } : item;
      r.owner.answer = call => args(call).node_id === anchor.nodeId
        ? answer({ ...call, args: { ...args(call), node_id: undefined, ordinal: moved } }) : answer(call);
      r.owner.rewrite(r.owner.total);
      moved = anchor.ordinal - 25;
      const stale = r.owner.answer(held!);
      if (stale.ok) throw new Error("fixture did not expire the ordinal restore");
      r.owner.answered.add(held!.id);
      r.t.ownerError(held!.id, stale.code, stale.code, stale.details);
      await flush();
      held = r.since(mark)[1];
      expect(args(held!).node_id).toBe(anchor.nodeId);
    }
    r.owner.answered.add(held!.id);
    const heldRevision = r.owner.revision;
    const reply = r.owner.answer(held!);
    if (!reply.ok) throw new Error(`expected a successful held ${phase} reply: ${reply.code}`);
    const publishedRevisions: (number | undefined)[] = [];
    const stopPublishing = restored.acceptedView.subscribe(view => publishedRevisions.push(view.revision));
    const beforeHint = r.calls().length;
    if (phase === "anchor recovery") {
      r.owner.rewrite(r.owner.total);
      moved -= 25;
    } else {
      r.owner.append(1);
    }
    r.t.push({ t: "changed", config_changed: false, thread_ids: [r.handle.threadId], list: false });
    r.t.ok(held!.id, reply.result);
    await flush();
    expect(publishedRevisions).not.toContain(heldRevision);
    if (phase === "anchor recovery") {
      const [retry] = r.since(beforeHint);
      expect(retry && args(retry).node_id, "first retry targets the surviving node, not an ordinal or the tail").toBe(anchor.nodeId);
    }
    await r.settle();
    stopPublishing();
    expect(publishedRevisions).not.toContain(heldRevision);
    // The scroller can resolve the saved pixel offset once the replacement rows are measured.
    paint({ ...r, w: restored });
    expect(restored.anchor(restored.scrollTop)).toEqual({ ...anchor, ordinal: moved });
    expect(restored.following.value).toBe(false);
    expect(restored.acceptedView.peek().revision).toBe(r.owner.revision);
    expect(restored.acceptedView.peek().range?.last).toBeLessThan(r.owner.total - 1);
    const published = r.calls().length;
    r.owner.append(1);
    r.t.push({ t: "changed", config_changed: false, thread_ids: [r.handle.threadId], list: false });
    await r.settle();
    expect(restored.newer.value).toBe(true);
    expect(r.calls()).toHaveLength(published);
    stop();
    restored.dispose();
    close(r);
  });
  it("retains the anchor during opposite-edge eviction", async () => {
    const r = await open(5000);
    const budget = r.data.retainedBudget;
    for (let k = 0; k < 16; k++) await older(r);
    r.w.view(200, VIEW, false);
    const anchor = r.w.anchor(200);
    budget.setLimit(budget.usage.peek().pinned);
    budget.setLimit(DEFAULT_RETAINED_BYTES);
    r.pause(); await r.settle(); paint(r);
    expect(r.w.anchor(r.w.scrollTop)).toEqual(anchor);
    close(r);
  });
});

describe("append, rewind and delayed replies", () => {
  it("keeps windows after a verified append while reading an older edge", async () => {
    const r = await open(500);
    r.owner.append(3);
    await older(r);
    expect(r.w.pathChanged.value).toBe(false);
    expect(r.w.total).toBe(503);
    expect(r.w.isLoaded(450)).toBe(true);
    expect(r.w.isLoaded(300)).toBe(true);
    close(r);
  });
  it("recovers at the same node after a revision rewrite that preserves it", async () => {
    const r = await open(5000);
    r.w.view(200, VIEW, false);
    const anchor = r.w.anchor(200);
    r.owner.revision++;
    r.pause(); await r.settle(); paint(r);
    expect(r.w.pathChanged.value).toBe(false);
    expect(r.w.anchor(r.w.scrollTop)).toEqual(anchor);
    close(r);
  });
  it("recovers a surviving node at its new ordinal after compaction", async () => {
    const r = await open(5000);
    r.w.view(205, VIEW, false);
    const anchor = r.w.anchor(205);
    const kind = r.w.itemAt(anchor.ordinal)!.kind;
    r.w.measure([[anchor.ordinal, 137]]);
    r.owner.rewrite(3000);
    const at = 2400;
    r.owner.decorate = (i, item) => i === at ? { ...item, node_id: anchor.nodeId, kind } : item;
    const answer = r.owner.answer.bind(r.owner);
    r.owner.answer = (call) => (call.args as { node_id?: string }).node_id === anchor.nodeId
      ? answer({ ...call, args: { ...call.args as object, node_id: undefined, ordinal: at } }) : answer(call);
    r.pause(); await r.settle();
    expect(r.w.pathChanged.value).toBe(false);
    expect(r.w.heightOf(at)).toBe(137);
    expect(r.w.anchor(r.w.scrollTop)).toEqual({ ...anchor, ordinal: at });
    close(r);
  });
  it("recovers at the nearest surviving ordinal when the anchor node is removed", async () => {
    const r = await open(500);
    try {
      await older(r);
      r.w.view(200, VIEW, false);
      const anchor = r.w.anchor(200);
      expect(anchor.nodeId).toBeDefined();
      expect(anchor.ordinal).toBeLessThan(450);
      r.owner.rewrite(450);
      r.pause(); await r.settle(); paint(r);
      expect(r.w.pathChanged.value).toBe(true);
      expect(r.w.total).toBe(450);
      expect(r.w.following.value).toBe(false);
      expect(r.w.anchor(r.w.scrollTop)).toMatchObject({ ordinal: anchor.ordinal, nodeId: r.owner.nodeId(anchor.ordinal) });
      expect(r.w.rangeItems().every((item) => item.node_id?.startsWith("n1-"))).toBe(true);
    } finally { close(r); }
  });
  it("falls back to the new tail after a rewind removes the anchor ordinal too", async () => {
    const r = await open(5000);
    r.w.view(200, VIEW, false);
    r.owner.rewrite(2500);
    r.pause(); await r.settle(); paint(r);
    expect(r.w.pathChanged.value).toBe(true);
    expect(r.w.total).toBe(2500);
    expect(r.w.following.value).toBe(false);
    expect(r.w.renderRange()!.last).toBe(2499);
    close(r);
  });
});

describe("following and leaving", () => {
  it("discovers after the known tail then atomically qualifies the fresh selected window for a small append", async () => {
    const r = await open(300);
    r.w.view(r.w.totalHeight() - VIEW, VIEW, true);
    r.owner.append(2);
    const mark = r.calls().length;
    r.w.changed(); await r.settle();
    expect(r.since(mark)).toHaveLength(2);
    expect(args(r.since(mark)[0]!)).toMatchObject({ ordinal: 299, before: 0, expect_node_id: "n0-299" });
    expect(args(r.since(mark)[1]!)).toMatchObject({items:true});
    expect(r.since(mark).every(call=>args(call).after!==undefined&&Number(args(call).after)+Number(args(call).before)+1<=200)).toBe(true);
    expect(r.w.total).toBe(302);
    expect(r.w.isLoaded(301)).toBe(true);
    expect(r.w.following.value).toBe(true);
    close(r);
  });
  it("jumps across a large append with two bounded reads, not a walk", async () => {
    const r = await open(300);
    r.owner.append(100_000);
    const mark = r.calls().length;
    r.w.changed(); await r.settle();
    expect(r.since(mark)).toHaveLength(2);
    expect(r.w.renderRange()).toEqual({ first: 100_200, last: 100_299 });
    expect(r.w.isLoaded(100_199)).toBe(false);
    close(r);
  });
  it("stays put on detached hints and offers an explicit return to the end", async () => {
    const r = await open(300);
    r.w.view(200, VIEW, false);
    const mark = r.calls().length;
    r.owner.append(5); r.w.changed(); r.w.changed(); await r.settle();
    expect(r.since(mark)).toHaveLength(0);
    expect(r.w.newer.value).toBe(true);
    r.w.jumpToEnd(); await r.settle();
    expect(r.w.total).toBe(305);
    expect(r.w.following.value).toBe(true);
    expect(r.w.newer.value).toBe(false);
    close(r);
  });
  it("recovers a rewritten followed tail", async () => {
    const r = await open(300);
    r.owner.rewrite(120); r.w.changed(); await r.settle();
    expect(r.w.pathChanged.value).toBe(true);
    expect(r.w.total).toBe(120);
    expect(r.w.isLoaded(119)).toBe(true);
    close(r);
  });
  it("preserves the old run while navigating, and cancels a late tail on upward motion", async () => {
    const r = await open(10_000);
    for (let i = 0; i < 20; i++) await older(r);
    const range = r.w.renderRange();
    r.w.jumpToEnd(); await flush();
    const pending = r.calls().at(-1)!;
    expect(r.w.pendingNavigation).toBe(true);
    expect(r.w.renderRange()).toEqual(range);
    r.w.view(200, VIEW, false);
    expect(r.t.cancels()).toContain(pending.id);
    expect(r.w.pendingNavigation).toBe(false);
    const result = r.owner.answer(pending);
    r.owner.answered.add(pending.id);
    if (result.ok) r.t.ok(pending.id, result.result);
    await flush();
    expect(r.w.following.value).toBe(false);
    expect(r.w.renderRange()).toEqual(range);
    close(r);
  });
  it("allows retry after a failed explicit tail navigation", async () => {
    const r = await open();
    r.w.view(200, VIEW, false);
    r.w.jumpToEnd(); await flush();
    const pending = r.calls().at(-1)!;
    r.owner.answered.add(pending.id);
    r.t.ownerError(pending.id, "io_failed", "synthetic read failure"); await flush();
    expect(r.w.pendingNavigation).toBe(false);
    expect(r.w.error.value).toMatchObject({ diagnosticText: "synthetic read failure" });
    r.w.retry(); await r.settle();
    expect(r.w.following.value).toBe(true);
    expect(r.w.error.value).toBeUndefined();
    close(r);
  });
  it("cancels active reads and sends nothing after disposal", async () => {
    const r = await open(100_000);
    r.w.view(0, VIEW, false); r.pause(); await flush();
    expect(r.w.readsInFlight).toBeGreaterThan(0);
    const pending = r.calls().filter((c) => !r.owner.answered.has(c.id)).map((c) => c.id);
    r.w.dispose();
    for (const id of pending) expect(r.t.cancels()).toContain(id);
    const mark = r.t.sent.length;
    r.w.view(0, VIEW, false); r.w.changed(); r.pause(); await r.settle();
    expect(r.t.sent.length).toBe(mark);
    r.data.stop();
  });
});
it("recovery drains coalesced changed hints once without waiting for another hint", async () => {
 const r=await open(10);
 try {
  r.owner.rewrite(10);r.w.changed();await flush();
  const probe=r.calls().at(-1)!;r.owner.answered.add(probe.id);const probeReply=r.owner.answer(probe);if(probeReply.ok)r.t.ok(probe.id,probeReply.result);else r.t.ownerError(probe.id,probeReply.code,"Synthetic cursor expiry",probeReply.details);await flush();
  const byNode=r.calls().at(-1)!;expect(byNode.id).not.toBe(probe.id);expect(args(byNode).node_id).toBe("n0-9");
  r.owner.answered.add(byNode.id);const missing=r.owner.answer(byNode);if(missing.ok)throw new Error('fixture');
  r.t.ownerError(byNode.id,missing.code,"Synthetic missing anchor",missing.details);await flush();
  const recover=r.calls().at(-1)!;expect(recover.id).not.toBe(byNode.id);r.owner.answered.add(recover.id);
  const old=r.owner.answer(recover);if(!old.ok)throw new Error('fixture');
  r.owner.append(1);const mark=r.calls().length;r.w.changed();r.w.changed();await flush();expect(r.calls()).toHaveLength(mark);
  r.t.ok(recover.id,old.result);await flush();expect(r.calls()).toHaveLength(mark+1);
  await r.settle();expect(r.w.acceptedView.peek().rows.map(n=>n.node_id)).toContain(r.owner.nodeId(10));
 } finally {close(r);}
});

describe("body availability downgrades", () => {
  it("retains a qualified final body across a response-budget tail omission", async () => {
    let bodyAvailable = true;
    const r = await rig(95, {
      decorate: (i, item) => i === 94
        ? (bodyAvailable
          ? { ...item, items: [{ kind: "text", item_identity: "n0-94/body", text: "qualified-final-body", text_complete: true }] }
          : { ...item, items: null, items_unavailable_reason: "response_budget" })
        : item,
    });
    await r.settle();
    expect(r.w.itemAt(94)?.items?.[0]).toMatchObject({ kind: "text", text: "qualified-final-body" });
    bodyAvailable = false;
    r.w.changed();
    await r.settle();
    expect(r.w.itemAt(94)?.node_id).toBe("n0-94");
    expect(r.w.itemAt(94)?.items?.[0]).toMatchObject({ kind: "text", text: "qualified-final-body" });
    expect(r.w.acceptedView.peek().rows.find(row => row.node_id === "n0-94")?.items?.[0]).toMatchObject({ text: "qualified-final-body" });
    r.w.dispose(); r.data.stop();
  });
});

describe("authority negatives for body availability", () => {
  it("does not preserve a body for explicit empty or non-response-budget authority", async () => {
    const make = async (replacement: Record<string, unknown>) => {
      let downgraded = false;
      const r = await rig(95, { decorate: (i, item) => i === 94
        ? (!downgraded ? { ...item, items: [{ kind: "text", item_identity: "n0-94/body", text: "qualified-final-body", text_complete: true }] } : { ...item, ...replacement }) : item });
      await r.settle(); downgraded = true; r.w.changed(); await r.settle(); return r;
    };
    const empty = await make({ items: [] });
    expect(empty.w.itemAt(94)?.items).toEqual([]);
    empty.w.dispose(); empty.data.stop();
    const source = await make({ items: [{ kind: "unavailable", item_identity: "n0-94/body", reason: "source_budget" }] });
    expect(source.w.itemAt(94)?.items?.[0]).toMatchObject({ kind: "unavailable", reason: "source_budget" });
    expect(source.w.itemAt(94)?.items_unavailable_reason).toBeUndefined();
    source.w.dispose(); source.data.stop();
  });
});

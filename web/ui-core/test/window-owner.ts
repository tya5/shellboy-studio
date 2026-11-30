import { RetainedBudget } from "../../data/src/retained-budget";
import type { Outcome } from "../../data/src/errors";
const nextOrdinal = () => { let ordinal = 0; return () => ++ordinal; };
// An owner double for `history.window`, behind the data layer's fake transport.
import { connected, FakeTransport, flush, type CallFrame } from "../../data/test/harness";
import { refuseOwnerArgs } from "../../data/test/owner-limits";
import { ShellboyData, type ThreadHandle } from "../../data/src";
import type { Schedule } from "../../data/src/live";
import { ConversationWindow, type WindowOptions } from "../src/window";
import { captureConversationInput, captureCurrentWork } from "../src/conversation-input";

export class WindowOwner {
  revision = 1;
  /** Node ids along the selected path; a generation tag makes a rewritten path distinguishable. */
  gen = 0;
  total: number;
  hiddenEvery = 7;
  decorate: (i: number, item: Record<string, unknown>) => Record<string, unknown> = (_i, item) => item;
  answered = new Set<number>();
  constructor(total: number) {
    this.total = total;
  }
  nodeId = (i: number): string => `n${this.gen}-${i}`;
  append(n: number): void {
    this.total += n;
    this.revision++;
  }
  /** A rewind or compaction: the path from `from` on is different. */
  rewrite(newTotal: number, from = 0): void {
    this.gen++;
    this.total = newTotal;
    this.revision++;
    void from;
  }
  private item(i: number): Record<string, unknown> {
    const kind = i % this.hiddenEvery === 3 ? "event" : i % 2 ? "assistant_response" : "user";
    return this.decorate(i, {
      node_id: this.nodeId(i),
      kind,
      excerpt: `text ${i}`,
      provenance: { created_at: "2026-11-07T10:00:00+00:00", sender: { kind: "human" } },
      selection: { ordinal: i },
    });
  }
  answer(c: CallFrame): { ok: true; result: unknown } | { ok: false; code: string; details?: unknown } {
    const refusal = refuseOwnerArgs(c);
    if (refusal) return refusal;
    if (c.command !== "history.window") return { ok: true, result: {} };
    const a = c.args as { thread_id?: string; ordinal?: number; node_id?: string; expect_node_id?: string; before?: number; after?: number };
    const before = a.before ?? 20;
    const after = a.after ?? 20;
    const stale = { ok: false as const, code: "cursor_expired", details: { revision: this.revision, total: this.total } };
    let at = this.total - 1;
    let from: number;
    let to: number;
    if (a.node_id !== undefined) {
      const m = /^n(\d+)-(\d+)$/.exec(a.node_id);
      if (!m || Number(m[1]) !== this.gen || Number(m[2]) >= this.total) return stale;
      at = Number(m[2]);
      from = at - before;
      to = at + after;
    } else if (a.ordinal !== undefined) {
      if (a.ordinal >= this.total) return stale;
      if (a.expect_node_id !== undefined && a.expect_node_id !== this.nodeId(a.ordinal)) return stale;
      from = a.ordinal - before;
      to = a.ordinal + after;
    } else {
      from = at - before;
      to = at;
    }
    from = Math.max(0, from);
    to = Math.min(this.total - 1, to);
    const items = [];
    for (let i = from; i <= to; i++) items.push(this.item(i));
    return { ok: true, result: { thread_id: a.thread_id ?? "t", revision: this.revision, total: this.total, items } };
  }
}

export interface FixtureSemanticProducer { advance(attemptId: string): void; emitLive(attemptId: string, offset: number, text: string): void; }
export type BoundWindowInput = { state: FixtureSemanticProducer; capture: Parameters<ConversationWindow["bindConversationInput"]>[0]; }
const boundInputs = new WeakMap<ConversationWindow, BoundWindowInput>();
export const boundWindowInput = (window: ConversationWindow): BoundWindowInput | undefined => boundInputs.get(window);

export function createBoundWindow(
  reader: ConstructorParameters<typeof ConversationWindow>[0],
  handle: ThreadHandle,
  input: BoundWindowInput,
  options: Partial<WindowOptions> = {},
): ConversationWindow {
  const window = new ConversationWindow(reader, { budget: new RetainedBudget(), cache: handle.readCache, scope: handle.threadId, ...options });
  if (!window.bindCurrentThread(handle)) throw new Error("window owner binding failed");
  if (!window.bindConversationInput(input.capture)) throw new Error("window semantic binding failed");
  boundInputs.set(window, input);
  return window;
}

export interface Rig {
  t: FakeTransport;
  owner: WindowOwner;
  handle: ThreadHandle;
  data: ShellboyData;
  w: ConversationWindow;
  reopen: () => ConversationWindow;
  /** Fire the pause timer, if one is armed. */
  pause(): void;
  /** Answer every unanswered call from the owner. */
  settle(done?: () => boolean): Promise<void>;
  calls(): CallFrame[];
  /** Window calls sent since the mark. */
  since(mark: number): CallFrame[];
  producer: FixtureSemanticProducer;
}

export async function rig(total: number, options: { capability?: boolean; threadId?: string; decorate?: (i: number, item: Record<string, unknown>) => Record<string, unknown>; schedule?: Schedule } = {}): Promise<Rig> {
  const t = new FakeTransport();
  const liveQueue = new Set<() => void>();
  const schedule = options.schedule ?? ((callback: () => void) => {
    liveQueue.add(callback);
    queueMicrotask(() => { if (liveQueue.delete(callback)) callback(); });
  });
  const data = new ShellboyData({ retainedBudget: new RetainedBudget(), transport: t, newId: () => "id", schedule });
  data.start();
  t.open();
  if (connected.state !== "connected") throw new Error("fixture");
  const info = { ...connected, info: { ...connected.info, capabilities: options.capability === false ? [] : ["history.window"] } };
  t.push({ t: "hello", bridge_version: "0.1.0", owner: info });
  await flush();
  const owner = new WindowOwner(total);
  if (options.decorate) owner.decorate = options.decorate;
  const handle = mustOpen(data.openThread(options.threadId ?? "t", nextOrdinal()));
  let armed: (() => void) | undefined;
  const opts: WindowOptions = {
    budget: data.retainedBudget,
    cache: data.reads,
    scope: handle.threadId,
    setTimer: (fn) => {
      armed = fn;
      return () => {
        if (armed === fn) armed = undefined;
      };
    },
  };
  const drainLive = () => { if (!options.schedule) while (liveQueue.size) { const callback = liveQueue.values().next().value!; liveQueue.delete(callback); callback(); } };
  const producer: FixtureSemanticProducer = { advance: attemptId => producer.emitLive(attemptId, 0, attemptId), emitLive: (attemptId, offset, text) => {
    t.push({ t: "live", thread_id: handle.threadId, attempt_id: attemptId, gap: false, deltas: [{ offset, reasoning: false, text }] });
    drainLive();
  } };
  const openWindow = () => {
    let windowRef: ConversationWindow;
    windowRef = createBoundWindow({ read: (a, c) => handle.readWindow(a, c) }, handle, { state: producer, capture: (snapshot, _replacement, retiring) => {
      const capability = windowRef.acceptedView.currentCapability;
      return captureConversationInput(snapshot, { scope: handle.threadId, threadId: handle.threadId, records: handle.handoff.value, retiring, work: captureCurrentWork(handle.threadId, handle.work.value.value), current: () => windowRef.isCurrentThread(handle) && windowRef.acceptedView.currentCapability === capability });
    } }, opts);
    return windowRef;
  };
  const w = openWindow();
  const calls = () => t.calls("history.window");
  const settle = async (done?: () => boolean) => {
    if (!done) {
      for (let i = 0; i < 20; i++) {
        await flush();
        const todo = t.calls().filter((c) => !owner.answered.has(c.id));
        if (todo.length === 0) return;
        for (const c of todo) {
          owner.answered.add(c.id);
          const r = owner.answer(c);
          if (r.ok) t.ok(c.id, r.result);
          else t.ownerError(c.id, r.code, r.code, r.details);
        }
      }
      throw new Error("fixture settle incomplete: owned RPC completion bound exhausted");
    }
    let finish!: () => void, fail!: (error: Error) => void;
    const completion = new Promise<void>((resolve, reject) => { finish = resolve; fail = reject; });
    const stop = setTimeout(() => fail(new Error("fixture settle incomplete: accepted completion deadline")), 1000);
    const answer = (call: CallFrame) => {
      if (owner.answered.has(call.id)) return;
      owner.answered.add(call.id);
      const r = owner.answer(call);
      if (r.ok) t.ok(call.id, r.result);
      else { t.ownerError(call.id, r.code, r.code, r.details); fail(new Error(`fixture owner error: ${r.code}`)); }
    };
    const unsubscribe = w.acceptedView.subscribe(() => { if (done()) finish(); });
    t.onCall = answer;
    for (const call of t.calls().filter(c => !owner.answered.has(c.id))) answer(call);
    if (done()) finish();
    try { await completion; } finally { clearTimeout(stop); unsubscribe(); t.onCall = undefined; }
  };
  return {
    t, owner, handle, data, w, producer,
    reopen: () => { w.dispose(); return openWindow(); },
    pause: () => {
      const f = armed;
      armed = undefined;
      f?.();
    },
    settle,
    calls,
    since: (mark) => calls().slice(mark),
  };
}

function mustOpen<T>(result: Outcome<T>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

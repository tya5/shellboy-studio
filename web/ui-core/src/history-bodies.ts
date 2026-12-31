import { batch } from "@preact/signals-core";
import { Cancel, type ShellboyData, type ThreadContext } from "../../data/src";
import { RetainedMap, retainedStringBytes, type RetainedBudget } from "../../data/src/retained-budget";

import { refusalWords } from "./refusal-words";
import type { Translate } from "./i18n";

export interface BodyState {
  cwd?: string;
  bounded?: true;
  text: string | undefined;
  loading: boolean;
  error: string | undefined;
  continuation?: string;
  /** The person asked for this full message and its read runs (Studio issue 658). A background read alone never sets
   * it: Show the full message stays pressable then, and a press joins that read. */
  asked?: true;
}

export interface BodyLocation { nodeId: string; ordinal: number | undefined }

export class RetainedBodies {
  readonly reads = new Map<string, {
    cancel: Cancel; manualAuthorized: boolean; promise: Promise<void>;
    interests: Set<{ view: HistoryBodies; onePage: boolean; current(): boolean; release(): void }>;
  }>();
  private readonly entries: RetainedMap<string, BodyState>;
  constructor(budget: RetainedBudget) { this.entries = new RetainedMap(budget, undefined, true); }
  get(key: string) { return this.entries.get(key); }
  peek(key: string) { return this.entries.peek(key); }
  touch(key: string) { this.entries.touch(key); }
  set(key: string, body: BodyState | undefined, strict?: boolean): boolean {
    if (!body) { this.entries.delete(key); return true; }
    const bytes = 64 + retainedStringBytes(key) + [body.text, body.cwd, body.bounded ? undefined : body.error, body.continuation].reduce((n, s) => n + (s === undefined ? 0 : retainedStringBytes(s)), 0);
    return this.entries.set(key, body, bytes, strict);
  }
  pin(key: string) { return this.entries.pin(key); }
  clear() { batch(() => { for (const read of this.reads.values()) read.cancel.cancel(); this.entries.clear(); }); }
}

/** Per-view read lifetime; saved bodies are shared across window and detail views. */
export class HistoryBodies {
  readonly interests = new Set<{ key: string; position: BodyLocation; release(): void }>();
  private closed = false;
  get active() { return !this.closed; }
  constructor(readonly store: RetainedBodies) {}
  static key(nodeId: string, variant?: string) { return JSON.stringify([nodeId, variant]); }
  get(nodeId: string, variant?: string) { return this.store.get(HistoryBodies.key(nodeId, variant)); }
  peek(key: string) { return this.store.peek(key); }
  pin(key: string) { return this.store.pin(key); }
  reading(key: string) { return [...this.interests].some(interest => interest.key === key); }
  reconcile(ordinalOf: (position: BodyLocation) => number | undefined) {
    for (const interest of this.interests) {
      const ordinal = ordinalOf(interest.position);
      if (ordinal === undefined) interest.release();
      else interest.position.ordinal = ordinal;
    }
  }
  dispose() { this.closed = true; this.reconcile(() => undefined); }
}

/** Read one saved node for either a mounted Conversation or an exact detail. */
export async function readHistoryBody(operations: ShellboyData["operations"], context: ThreadContext, bodies: HistoryBodies,
  position: BodyLocation, translate: () => Translate, { identity, current, manual, onePage, lifetime }: {
    identity?: string; current(token: { manualAuthorized: boolean }): boolean; manual: boolean; onePage?: boolean; lifetime?: Cancel;
  }): Promise<void> {
  const { nodeId } = position;
  const key = HistoryBodies.key(nodeId, identity), store = bodies.store;
  const cached = store.peek(key);
  if (!bodies.active || lifetime?.cancelled || !current({ manualAuthorized: manual })) return;
  if (cached?.bounded || cached?.text !== undefined && !cached.loading && !cached.error && cached.continuation === undefined) {
    store.touch(key);
    return;
  }
  const existing = store.reads.get(key);
  const run: NonNullable<typeof existing> = existing ?? { cancel: new Cancel(), manualAuthorized: manual, interests: new Set(), promise: Promise.resolve() };
  if (manual) run.manualAuthorized = true;
  if (![...run.interests].some(interest => interest.view === bodies)) {
    const release = () => {
      forget?.();
      bodies.interests.delete(local);
      run.interests.delete(interest);
      if (!run.interests.size && store.reads.get(key) === run) run.cancel.cancel();
    };
    const local = { key, position, release };
    const interest = { view: bodies, onePage: !!onePage, current: () => current(run), release };
    bodies.interests.add(local);
    run.interests.add(interest);
    const forget = lifetime?.add(release);
  }
  if (existing) {
    if (manual && cached?.loading && !cached.asked) store.set(key, { ...cached, asked: true });
    return run.promise;
  }
  store.reads.set(key, run);
  const unpin = store.pin(key);
  const loadingState = (prefix: BodyState | undefined): BodyState => ({ text: undefined, ...prefix,
    loading: true, error: undefined, ...(run.manualAuthorized && { asked: true as const }) });
  let prefix = cached;
  const finish = () => batch(() => {
    if (store.reads.get(key) !== run) return;
    store.reads.delete(key);
    if (store.peek(key)?.loading) store.set(key, prefix);
    for (const interest of run.interests) interest.release();
    unpin();
  });
  run.cancel.add(finish);
  run.promise = Promise.resolve().then(async () => {
    const live = () => !run.cancel.cancelled && [...run.interests].some(interest => interest.current());
    const fail = (error: string, bounded?: true) => {
      store.set(key, { text: undefined, ...prefix, loading: false, error, bounded });
    };
    while (live()) {
      const cursor = prefix?.continuation;
      const out = await operations.historyGet(context, { node_id: nodeId, ...(cursor !== undefined && { cursor }) }, { cancel: run.cancel });
      if (!live()) return;
      if (!out.ok) { if (out.error.kind !== "cancelled") fail(refusalWords(translate(), "read", out.error)); return; }
      const continuation = out.value.next_cursor;
      if (out.value.node_id !== nodeId || continuation !== undefined && continuation === cursor) {
        fail(translate()("work.textUnavailable")); return;
      }
      const next = { text: (prefix?.text ?? "") + out.value.text, cwd: out.value.cwd ?? prefix?.cwd, continuation, loading: false, error: undefined };
      const more = continuation !== undefined && (run.manualAuthorized || [...run.interests].some(interest => !interest.onePage && interest.current()));
      const accepted = batch(() => {
        if (!store.set(key, more ? loadingState(next) : next, true)) return false;
        prefix = next;
        return true;
      });
      if (!accepted) { fail(translate()("work.textUnavailable"), true); return; }
      if (!more) return;
    }
  }).finally(finish);
  store.set(key, loadingState(prefix));
  return run.promise;
}

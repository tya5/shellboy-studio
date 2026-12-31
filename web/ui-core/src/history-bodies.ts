import { Cancel, type ShellboyData, type ThreadContext } from "../../data/src";
import { RetainedMap, retainedStringBytes, type RetainedBudget } from "../../data/src/retained-budget";

import { refusalWords } from "./refusal-words";
import type { Translate } from "./i18n";

export interface BodyState {
  cwd?: string;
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
  private readonly entries: RetainedMap<string, BodyState>;
  constructor(budget: RetainedBudget) { this.entries = new RetainedMap(budget, undefined, true); }
  get(key: string) { return this.entries.get(key); }
  peek(key: string) { return this.entries.peek(key); }
  touch(key: string) { this.entries.touch(key); }
  set(key: string, body: BodyState | undefined): boolean {
    if (!body) { this.entries.delete(key); return true; }
    const bytes = 64 + retainedStringBytes(key) + [body.text, body.cwd, body.error, body.continuation].reduce((n, s) => n + (s === undefined ? 0 : retainedStringBytes(s)), 0);
    return this.entries.set(key, body, bytes);
  }
  pin(key: string) { return this.entries.pin(key); }
  clear() { this.entries.clear(); }
}

/** Per-view read lifetime; saved bodies are shared across window and detail views. */
export class HistoryBodies {
  readonly reads = new Map<string, { position: BodyLocation; manualAuthorized: boolean; cancel: Cancel }>();
  private closed = false;
  get active() { return !this.closed; }
  constructor(private readonly store: RetainedBodies) {}
  static key(nodeId: string, variant?: string) { return JSON.stringify([nodeId, variant]); }
  get(nodeId: string, variant?: string) {
    return this.store.get(HistoryBodies.key(nodeId, variant));
  }
  peek(key: string) { return this.store.peek(key); }
  touch(key: string) { this.store.touch(key); }
  pin(key: string) { return this.store.pin(key); }
  set(key: string, body: BodyState | undefined) { return !this.closed && this.store.set(key, body); }
  reconcile(ordinalOf: (position: BodyLocation) => number | undefined) {
    for (const [key, read] of this.reads) {
      const ordinal = ordinalOf(read.position);
      if (ordinal !== undefined) { read.position.ordinal = ordinal; continue; }
      read.cancel.cancel();
      this.reads.delete(key);
    }
  }
  dispose() {
    this.reconcile(() => undefined);
    this.closed = true;
  }
}

/** Read one saved node for either a mounted Conversation or an exact detail. */
export async function readHistoryBody(operations: ShellboyData["operations"], context: ThreadContext, bodies: HistoryBodies,
  position: BodyLocation, translate: () => Translate, { identity, current, manual, onePage, lifetime }: {
    identity?: string; current(token: { manualAuthorized: boolean }): boolean; manual: boolean; onePage?: boolean; lifetime?: Cancel;
  }): Promise<void> {
  const nodeId = position.nodeId;
  const cacheKey = HistoryBodies.key(nodeId, identity);
  const tokens = bodies.reads;
  const set = (body: BodyState | undefined) => bodies.set(cacheKey, body);
  const cached = bodies.peek(cacheKey);
  if (cached?.text !== undefined && !cached.loading && cached.error === undefined && cached.continuation === undefined) {
    bodies.touch(cacheKey);
    return;
  }
  // One cache-slot owner; a manual click upgrades that token without a second RPC.
  const existing = tokens.get(cacheKey);
  if (existing !== undefined) {
    if (manual) {
      existing.manualAuthorized = true;
      const reading = bodies.peek(cacheKey);
      if (reading?.loading && !reading.asked) set({ ...reading, asked: true });
    }
    return;
  }
  const token = { position, manualAuthorized: manual, cancel: new Cancel() };
  tokens.set(cacheKey, token);
  const forget = lifetime?.add(() => token.cancel.cancel());
  const unpin = bodies.pin(cacheKey);
  let text = cached?.text ?? "";
  let cursor = cached?.continuation;
  const cwd = cached?.cwd;
  const keepPrefix = () => {
    if (tokens.get(cacheKey) !== token || !bodies.peek(cacheKey)?.loading) return;
    set(cursor === undefined ? cached : { text, cwd: bodies.peek(cacheKey)?.cwd, loading: false, error: undefined, continuation: cursor });
  };
  const stop = token.cancel.add(() => {
    keepPrefix();
    unpin();
  });
  try {
    if (!set({ text: cached?.text, cwd, loading: true, error: undefined, continuation: cursor, ...(token.manualAuthorized && { asked: true as const }) })) return;
    for (;;) {
      if (!current(token) || token.cancel.cancelled) return;
      const out = await operations.historyGet(context, { node_id: nodeId, ...(cursor !== undefined && { cursor }) }, { cancel: token.cancel });
      if (!current(token) || token.cancel.cancelled) return;
      if (!out.ok) {
        if (out.error.kind !== "cancelled") set({ text: cursor === undefined ? undefined : text, cwd: bodies.peek(cacheKey)?.cwd, loading: false, error: refusalWords(translate(), "read", out.error), continuation: cursor });
        return;
      }
      if (out.value.node_id !== nodeId) {
        set({ text: undefined, loading: false, error: "history body node mismatch" });
        return;
      }
      const next = text + out.value.text;
      const savedCwd = out.value.cwd ?? bodies.peek(cacheKey)?.cwd;
      const continuation = out.value.next_cursor;
      if (continuation !== undefined && continuation === cursor) {
        set({ text, cwd: savedCwd, loading: false, error: "History body continuation did not advance", continuation: cursor });
        return;
      }
      const loading = continuation !== undefined && (!onePage || token.manualAuthorized);
      if (!set({ text: next, cwd: savedCwd, loading, error: undefined, continuation, ...(loading && token.manualAuthorized && { asked: true as const }) })) {
        set({ ...bodies.peek(cacheKey)!, loading: false, error: translate()("work.textUnavailable") });
        return;
      }
      text = next;
      if (!loading || continuation === undefined) return;
      cursor = continuation;
    }
  } finally {
    keepPrefix();
    stop();
    unpin();
    forget?.();
    if (tokens.get(cacheKey) === token) tokens.delete(cacheKey);
  }
}

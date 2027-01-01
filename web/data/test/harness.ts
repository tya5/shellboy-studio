import type { PendingReply, ThreadDetails, ThreadSummary, ClientFrame, OwnerResponse, OwnerState, ServerFrame } from "../src/protocol";
import { refuseOwnerArgs } from "./owner-limits";
import { checkRequestShape } from "./request-shapes";
import { parseServerFrame } from "../src/protocol";
import type { ConnectionRefusal, Transport, TransportHandlers } from "../src/transport";

export type CallFrame = Extract<ClientFrame, { t: "call" }>;

// Build the pinned wire envelopes for synthetic owner replies. Malformed-wire
// witnesses bypass this fixture builder via okRaw.
function recordFixture(call: CallFrame | undefined, result: unknown): unknown {
  if (!call || !result || typeof result !== "object" || Array.isArray(result)) return result;
  const args = (call.args ?? {}) as Record<string, unknown>;
  const raw = result as Record<string, unknown>;
  const scope = { thread_id: args.thread_id };
  const fill = (page: Record<string, unknown>, filters: object, defaultLimit: number) =>
    ({ limit: args.limit ?? defaultLimit, filters, ...page });
  switch (call.command) {
    case "thread.list": return fill(raw, {}, 50);
    case "thread.tags": case "thread.cwds": case "message.recipients": return fill(raw, {}, 50);
    case "message.list": {
      const filters = { owed_by_thread_id: args.owed_by_thread_id ?? null, asked_by_thread_id: args.asked_by_thread_id ?? null,
        ...(args.to !== undefined && { to_omitted: true }), ...(args.reply_state !== undefined && { reply_state: args.reply_state }) };
      if (args.reply_state !== "awaiting") return fill(raw, filters, 16);
      // The fenced human page (every owner Studio connects to): each row has its order, the first page its fence.
      const items = Array.isArray(raw.items) ? raw.items.map(row => row && typeof row === "object" && !("order_key" in row)
        ? { ...row, order_key: [String((row as { created_at?: unknown }).created_at ?? "0"), `receipt-${String((row as { message_id?: unknown }).message_id)}`] } : row) : raw.items;
      return fill({ ...raw, items, ...(args.include_change_cursor === true && raw.change_cursor === undefined && { change_cursor: `fence-${call.id}` }) }, filters, 16);
    }
    case "status": return args.memory ? raw : fill(raw, { all: args.all ?? false, state: args.state ?? [], thread_id: args.thread_id ?? null }, 200);
    case "shell.list": return fill(raw, scope, 50);
    case "artifact.list": return fill(raw, scope, 32);
    case "artifact.get": return raw.versions && typeof raw.versions === "object"
      ? { ...raw, versions: fill(raw.versions as Record<string, unknown>, { artifact_id: args.artifact_id }, 32) } : raw;
    case "thread.branches": return args.range === undefined ? fill(raw, scope, 200) : raw;
    case "compact.list": return fill({ period: {}, ...raw }, scope, 50);
    default: return raw;
  }
}

/** A transport double: tests push server frames and inspect what the client sent. */
export class FakeTransport implements Transport {
  /** A transport whose lists are flat, as the enrolled one: no `roots` read (Studio issue 587). */
  flatThreadList?: true;
  handlers: TransportHandlers | undefined;
  isOpen = false;
  private readonly transcript: ClientFrame[] = [];
  private readonly callsById = new Map<number, CallFrame>();
  private readonly canceledIds = new Set<number>();
  get sent(): readonly ClientFrame[] { return this.transcript; }
  announcedIds = new Map<number, string>();
  onCall?: (call: CallFrame) => void;
  onOwnerCall?: (call: CallFrame) => void;
  private readonly requests: { command: string; match: (call: CallFrame) => boolean; receive: (call: CallFrame) => void }[] = [];

  /** Reserve the next exact request before the action that emits it. The test owns its reply. */
  request(command: string, match: (call: CallFrame) => boolean): Promise<CallFrame> {
    return new Promise(receive => { this.requests.push({ command, match, receive }); });
  }

  start(handlers: TransportHandlers): void {
    this.handlers = handlers;
  }
  send(frame: ClientFrame): boolean {
    if (!this.isOpen) return false;
    if (frame.t === "call") {
      const refusal = refuseOwnerArgs(frame);
      if (refusal) {
        const handlers = this.handlers;
        queueMicrotask(() => {
          if (this.isOpen && this.handlers === handlers) this.ownerError(frame.id, refusal.code, refusal.message);
        });
        return true;
      }
    }
    this.transcript.push(frame);
    if (frame.t === "cancel") this.canceledIds.add(frame.id);
    if (frame.t === "call") {
      if (!this.callsById.has(frame.id)) this.callsById.set(frame.id, frame);
      checkRequestShape(frame.command, frame.args);
      const index = this.requests.findIndex(request => request.command === frame.command && request.match(frame));
      this.onCall?.(frame);
      if (index < 0) this.onOwnerCall?.(frame);
      else this.requests.splice(index, 1)[0]!.receive(frame);
    }
    return true;
  }
  stop(): void {
    this.isOpen = false;
    this.handlers = undefined;
    this.requests.length = 0;
  }

  open(): void {
    this.isOpen = true;
    this.handlers!.onOpen();
  }
  drop(): void {
    this.isOpen = false;
    this.handlers!.onClose();
  }
  /** Studio's answer that it refuses this browser. */
  refuse(refusal: ConnectionRefusal): void {
    this.handlers!.onRefused(refusal);
  }
  push(frame: ServerFrame): void {
    this.handlers!.onFrame(frame);
  }
  /** Deliver wire text through the same decoder as the WebSocket transport. */
  pushRaw(text: string): void {
    const parsed = parseServerFrame(text);
    if (parsed.ok) this.handlers!.onFrame(parsed.frame);
    else this.handlers!.onInvalidFrame(parsed.reason, parsed.call);
  }

  calls(command?: string): CallFrame[] {
    return this.sent.filter((f): f is CallFrame => f.t === "call" && (!command || f.command === command));
  }
  watches(): Extract<ClientFrame, { t: "watch" }>[] {
    return this.sent.filter((f): f is Extract<ClientFrame, { t: "watch" }> => f.t === "watch");
  }
  cancels(): number[] {
    return this.sent.flatMap((f) => (f.t === "cancel" ? [f.id] : []));
  }

  wasCanceled(id: number): boolean {
    return this.canceledIds.has(id);
  }

  announce(id: number, operation_id: string): void {
    this.announcedIds.set(id, operation_id);
    this.push({ t: "operation_id", id, operation_id });
  }
  ok(id: number, result: unknown): void {
    this.okRaw(id, recordFixture(this.callsById.get(id), result));
  }
  okRaw(id: number, result: unknown): void {
    this.push({ t: "result", id, response: okResponse(result) });
  }
  ownerError(id: number, code: string, message = code, details?: unknown): void {
    this.push({
      t: "result",
      id,
      response: { protocol_version: 5, operation_id: "x", ok: false, error: { code, message, ...(details !== undefined && { details }) } },
    });
  }
}

export const okResponse = (result: unknown): OwnerResponse => ({
  protocol_version: 5,
  operation_id: "op",
  ok: true,
  result,
});

export const connected: OwnerState = { state: "connected", info: { protocol_version: 5, instance_id: "i1", capabilities: [] } };
export const connectedWithHistory: OwnerState = { state: "connected", info: { protocol_version: 5, instance_id: "i1", capabilities: ["history.window"] } };

export function summary(id: string, extra: Record<string, unknown> = {}): import("../src/protocol").ThreadSummary {
  const parent = typeof extra.parent_thread_id === "string" ? extra.parent_thread_id : undefined;
  return { thread_id: id, detail_revision: 1, title: `t-${id}`, cwd: "/", state: "idle", activity: "idle", updated_at: "u", excerpt: "", has_children: false, awaiting_named_count_exact: true, awaiting_replies_count_exact: true, awaiting_thread_count_exact: true,
    ...extra, ...(parent === undefined ? {} : { parent_thread_id: parent }) };
}
export function details(id: string, extra: Record<string, unknown> = {}): ThreadDetails {
  return { thread_id: id, title: `t-${id}`, cwd: "/", connection: "c", model: "m", shells_count: 0, detail_revision: 0, ...extra };
}

/** Let promise continuations run (no timers involved). */
export const flush = async (n = 8): Promise<void> => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};

const tagsOf = (t: unknown): string[] => (t as { tags?: string[] }).tags ?? [];
const isArchived = (t: unknown): boolean => (t as { archived_at?: string }).archived_at !== undefined;

export function pendingReply(id: string, from: string, to: { kind: "name"; name: string } | { kind: "thread"; thread_id: string }, excerpt: string): PendingReply {
  return { message_id: id, asked_by: from, ...(to.kind === "name" && { thread_id: from }), sender: { kind: "model", thread_id: from },
    recipient: to, excerpt, created_at: "2026-01-01T00:00:00Z" };
}

export const activeCursor = (seq = 0, instance = "i1") => btoa(JSON.stringify({ v: 1, instance_id: instance, seq })).replace(/=+$/, "");
export const activeBaseline = (items: ThreadSummary[] = [], seq = 0, instance = "i1") => ({
  coverage: "complete", change_cursor: activeCursor(seq, instance), items: items.map(row => ({ ...row, active: true })),
});

/** Saved facts held by a fake owner; reads return the current content. */
/** Core examines at most this many Threads for one `roots` request (Core #732, protocol 133). */
export const ROOTS_WINDOW = 200;

/**
 * Core's `roots` page: it examines at most ROOTS_WINDOW Threads from the cursor and returns the roots among them,
 * up to `limit`; the reply may be short or empty and still carry a cursor (Studio issue 587).
 */
function rootsPage(rows: readonly ThreadSummary[], root: (row: ThreadSummary) => boolean, shape: (row: ThreadSummary) => ThreadSummary,
  limit: number, cursor?: string) {
  let at = cursor ? Number(cursor.slice("roots:".length)) : 0;
  const items: ThreadSummary[] = [];
  for (let examined = 0; at < rows.length && examined < ROOTS_WINDOW && items.length < limit; at++, examined++) {
    if (root(rows[at]!)) items.push(shape(rows[at]!));
  }
  return { ok: true as const, result: { items, ...(at < rows.length ? { next_cursor: `roots:${at}` } : {}) } };
}

export class FakeOwnerDb {
  threads: Record<string, ReturnType<typeof summary>> = {};

  private withChildFlags(rows: readonly ThreadSummary[]) {
    const parents = new Set(rows.map(row => row.parent_thread_id));
    return (row: ThreadSummary) => ({ ...row, has_children: parents.has(row.thread_id) });
  }

  details: Record<string, ReturnType<typeof details>> = {};
  replies: PendingReply[] = [];
  history: Record<string, Record<string, unknown>[]> = {};
  historyEndedTurns: Record<string, readonly string[]> = {};
  historyRevisions: Record<string, number> = {};
  expiredCursors = new Set<string>();
  shells: Record<string, Record<string, unknown>[]> = {};
  work: Record<string, Record<string, unknown>[]> = {};
  outputs: Record<string, string> = {};
  bodies: Record<string, string> = {};
  messages: Record<string, Record<string, unknown>> = {};
  answered = new Set<number>();
  reads: string[] = [];

  /** A page of a list, like the owner's: `limit` items, and a cursor that continues the same list. */
  private page<T>(all: T[], limit: number | undefined, cursor: string | undefined): { ok: true; result: unknown } | { ok: false; code: string } {
    if (cursor !== undefined && this.expiredCursors.has(cursor)) return { ok: false, code: "cursor_expired" };
    const start = cursor ? Number(cursor) : 0;
    const end = start + (limit ?? 50);
    return { ok: true, result: { items: all.slice(start, end), ...(end < all.length ? { next_cursor: String(end) } : {}) } };
  }

  answer(c: CallFrame): { ok: true; result: unknown } | { ok: false; code: string; message?: string; details?: unknown } {
    const a = (c.args ?? {}) as Record<string, string>;
    this.reads.push(`${c.command}${a.thread_id ? ":" + a.thread_id : ""}${a.cursor ? "@" + a.cursor : ""}`);
    switch (c.command) {
      case "history.pending_cohort": return { ok: true, result: { read_sequence: 0, pending: { items: [], total: 0, total_exact: true } } };
      case "message.get": {
        const message = this.messages[a.message_id!];
        return message ? { ok: true, result: message } : { ok: false, code: "not_found" };
      }
      case "message.recipients": {
        const counts = new Map<string, number>();
        for (const { recipient } of this.replies) if (recipient.kind === "name")
          counts.set(recipient.name, (counts.get(recipient.name) ?? 0) + 1);
        return this.page([...counts.keys()].sort().map(name => ({ name, pending: { count: counts.get(name), exact: true } })), Number(a.limit), a.cursor);
      }
      case "message.list": {
        const rows = this.replies.filter(reply => a.owed_by_thread_id !== undefined
          ? reply.recipient.kind === "thread" && reply.recipient.thread_id === a.owed_by_thread_id
          : a.asked_by_thread_id !== undefined ? reply.asked_by === a.asked_by_thread_id
          : reply.recipient.kind === "name" && reply.recipient.name === a.to);
        return this.page(rows, Number(a.limit), a.cursor);
      }
      case "thread.active": {
        const rows = Object.values(this.threads);
        const enrich = this.withChildFlags(rows.filter(row => !isArchived(row)));
        const active = rows.filter(row => (row.awaiting_named_count ?? 0) > 0 || !["idle", "stopped", "completed"].includes(row.activity));
        return { ok: true, result: active.length <= 200 ? activeBaseline(active.map(enrich), 0, c.selected_instance) : { coverage: "incomplete" } };
      }
      case "thread.list": {
        const f = c.args as { count_only?: boolean; thread_ids?: string[]; parent?: string; roots?: boolean; tags?: string[]; cwd?: string; limit?: number; cursor?: string; state?: string; archived?: "exclude" | "include" | "only" };
        const rows = Object.values(this.threads);
        // The fake owner builds a parent index once per request, not once per row.
        const archived = f.thread_ids !== undefined ? "include" : f.archived ?? "exclude";
        const scopedRows = rows.filter(row => archived === "include" || (archived === "only") === isArchived(row));
        if (f.count_only) return { ok: true, result: { items: [], total: scopedRows.filter(row =>
          row.parent_thread_id === f.parent && (f.state !== "running" || row.activity === "running")).length } };
        const withChildren = this.withChildFlags(scopedRows);
        if (f.thread_ids !== undefined) return { ok: true, result: { items: f.thread_ids.flatMap(id => this.threads[id] ? [withChildren(this.threads[id])] : []) } };
        if (f.parent !== undefined) return this.page(scopedRows.filter(row => row.parent_thread_id === f.parent).map(withChildren), f.limit, f.cursor);
        // Core #732: a root's parent is absent, deleted, or outside this read's archive selection.
        const inSelection = new Set(scopedRows.map(row => row.thread_id));
        const root = (row: ThreadSummary) => row.parent_thread_id === undefined || !inSelection.has(row.parent_thread_id);
        if (f.roots) return rootsPage(scopedRows, root, withChildren, f.limit ?? 50, f.cursor);
        const scoped = scopedRows.map(withChildren);
        if (f.state !== undefined) return this.page(scoped.filter(row => row.state === f.state), f.limit, f.cursor);
        if (f.tags === undefined && f.cwd === undefined) return this.page(scoped, f.limit, f.cursor);
        // Like the owner: every tag must match (AND), the cwd is exact, a cursor continues one filter.
        const matching = scoped.filter((t) => (f.tags ?? []).every((tag) => tagsOf(t).includes(tag)) && (f.cwd === undefined || t.cwd === f.cwd));
        return this.page(matching, f.limit, f.cursor);
      }
      case "thread.tags":
        return this.page([...new Set(Object.values(this.threads).flatMap(tagsOf))].sort(), Number(a.limit), a.cursor);
      case "thread.cwds":
        return this.page([...new Set(Object.values(this.threads).map((t) => t.cwd))].sort(), Number(a.limit), a.cursor);
      case "thread.tag": {
        const f = c.args as { thread_ids: string[]; add?: string[]; remove?: string[] };
        const changed: string[] = [];
        const unchanged: string[] = [];
        const notFound: string[] = [];
        const next = new Map<string, string[]>();
        for (const id of f.thread_ids) {
          const t = this.threads[id];
          if (!t) {
            notFound.push(id);
            continue;
          }
          const now = new Set(tagsOf(t));
          for (const tag of f.add ?? []) now.add(tag);
          for (const tag of f.remove ?? []) now.delete(tag);
          if (now.size > 64) return { ok: false, code: "input_limit", message: "a Thread can have at most 64 tags" };
          next.set(id, [...now].sort());
          (JSON.stringify(next.get(id)) === JSON.stringify(tagsOf(t)) ? unchanged : changed).push(id);
        }
        for (const [id, tags] of next) (this.threads[id] as { tags?: string[] }).tags = tags;
        return { ok: true, result: { changed, unchanged, not_found: notFound, add: f.add ?? [], remove: f.remove ?? [] } };
      }
      case "status":
        return this.page(this.work[a.thread_id!] ?? [], Number(a.limit), a.cursor);
      case "thread.get":
        return this.details[a.thread_id!] ? { ok: true, result: this.details[a.thread_id!] } : { ok: false, code: "not_found" };
      case "history.window": {
        const args = c.args as { thread_id: string; before?: number; after?: number; ordinal?: number; node_id?: string; expect_node_id?: string; revision?: number; include_observation?: boolean };
        if (args.include_observation && (args.before ?? 0) + (args.after ?? 0) + 1 > 128)
          return { ok: false, code: "input_limit", message: "Selected observation exceeds its 128-node window bound" };
        const all = this.history[args.thread_id] ?? [];
        const total = all.length;
        const stale = { ok: false as const, code: "cursor_expired", details: { revision: this.historyRevisions[args.thread_id] ?? 1, total } };
        const nodeOrdinal = args.node_id === undefined ? undefined : all.findIndex(item => (item as {node_id?:string}).node_id === args.node_id);
        if (nodeOrdinal === -1 || (args.ordinal !== undefined && args.ordinal >= total)) return stale;
        const anchor = args.ordinal ?? nodeOrdinal ?? Math.max(0, total - 1);
        const selectedFirst = Math.max(0, anchor - (args.before ?? 0));
        const last = Math.min(total - 1, anchor + (args.after ?? 0));
        if (args.expect_node_id !== undefined && (all[anchor] as { node_id?: string } | undefined)?.node_id !== args.expect_node_id)
          return stale;
        const items = all.slice(selectedFirst, last + 1).map((item, index) => ({ ...item, selection: { ordinal: selectedFirst + index } }));
        const ownerEnded = this.historyEndedTurns[args.thread_id];
        const represented = new Set(items.map(item => (item as { provenance?: { turn_id?: string } }).provenance?.turn_id));
        const observation = args.include_observation && ownerEnded ? { ended_turn_ids: ownerEnded.filter(id => represented.has(id)) } : undefined;
        return { ok: true, result: { thread_id: args.thread_id, revision: this.historyRevisions[args.thread_id] ?? 1, total, items, ...(observation ? {observation} : {}) } };
      }
      case "shell.list":
        return { ok: true, result: { items: (this.shells[a.thread_id!] ?? []).map(row => ({ thread_id: a.thread_id, ...row })) } };
      case "shell.read": {
        const execution = Object.values(this.shells).flat().find(shell => shell.execution_id === a.execution_id);
        const active = execution && ["starting", "running", "stopping"].includes(String(execution.state));
        return { ok: true, result: { execution_id: a.execution_id, text: this.outputs[a.execution_id!] ?? "", output_complete: !active } };
      }
      case "history.read":
        return { ok: true, result: { node_id: a.node_id, kind: Object.values(this.work).some((rows) => rows.some((i) => i.message_id === a.node_id)) ? "user" : "assistant_response", text: this.bodies[a.node_id!] ?? "" } };
      default:
        return { ok: true, result: {} };
    }
  }
}

/** Respond to eligible owner requests as they arrive, leaving held calls to the test. */
export function respondAsOwner(t: FakeTransport, db: FakeOwnerDb, accepts: (call: CallFrame) => boolean = () => true): void {
  t.onOwnerCall = call => {
    if (!accepts(call)) return;
    queueMicrotask(() => {
      if (!t.isOpen || db.answered.has(call.id) || t.wasCanceled(call.id)) return;
      db.answered.add(call.id);
      const result = db.answer(call);
      if (result.ok) t.ok(call.id, result.result);
      else t.ownerError(call.id, result.code, result.message ?? result.code, result.details);
    });
  };
}

/** Answer every unanswered call from the db until none are left. */
export async function settle(t: FakeTransport, db: FakeOwnerDb): Promise<void> {
  let cursor = 0;
  const unanswered = (frame: ClientFrame): frame is CallFrame => frame.t === "call" && !db.answered.has(frame.id);
  for (let i = 0; i < 50; i++) {
    // A round takes a snapshot. Replies can append requests for the next round,
    // but calls already visited are either answered here or were answered before it.
    const todo = t.sent.slice(cursor).filter(unanswered);
    cursor = t.sent.length;
    if (todo.length === 0) {
      await flush();
      if (!t.sent.slice(cursor).some(unanswered)) return;
      continue;
    }
    for (const c of todo) {
      db.answered.add(c.id);
      // Core announces an ID only for a call that carries none; a page-made ID is the operation's ID (#618).
      if (!c.operation_id && ["message.send", "thread.fork", "thread.rewind"].includes(c.command)) t.announce(c.id, `owner-op:${c.id}`);
      const r = db.answer(c);
      if (r.ok) t.ok(c.id, r.result);
      else t.ownerError(c.id, r.code, r.message ?? r.code, r.details);
    }
    await flush();
  }
  throw new Error("settle did not converge");
}

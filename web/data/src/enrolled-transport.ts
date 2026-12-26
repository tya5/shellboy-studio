import { ENROLLED_TREE, enrolledTreeHeader, enrolledTreePage, enrolledTreeQuery } from "./enrolled-tree-wire";
import type { NamedWatch } from "./named-request-cut";
import type { ClientFrame } from "./protocol";
import { Reconnect, type TimerApi, type Transport, type TransportHandlers } from "./transport";

export type EnrolledRequest = ((path: string, body: object, signal?: AbortSignal) => Promise<unknown>) & {
  watchDenial?: (notify: (owner: string) => void) => () => void;
};

type Attempt = { controller: AbortController; deadline?: unknown };
type Watch = Extract<ClientFrame, { t: "watch" }>;
const WATCH_DEADLINE_MS = 12_000; // Above the relay's 10 s request budget.

export function enrolledTransport(endpoint: string, request: EnrolledRequest, denied: () => void,
  reached: (reachable: boolean) => void = () => {}, timers?: TimerApi): Transport {
  const reads = new Map<number, { controller: AbortController; deadline?: unknown }>();
  const reconnect = new Reconnect(timers);
  let unwatchDenial: (() => void) | undefined;
  let sink: TransportHandlers | undefined;
  let attempt: Attempt | undefined;
  let wanted: Watch | undefined;
  let cursor: string | undefined;
  let open = false;
  let stoppedByDenial = false;
  let lost = false;
  let treeMode = false;

  const abort = (id: number) => {
    const read = reads.get(id);
    reads.delete(id);
    if (read?.deadline !== undefined) reconnect.timers.clear(read.deadline);
    read?.controller.abort();
  };
  function endAttempt() {
    const old = attempt;
    attempt = undefined;
    if (!old) return;
    reconnect.timers.clear(old.deadline);
    old.controller.abort();
  }
  function deny() {
    stoppedByDenial = true;
    for (const id of reads.keys()) abort(id);
    endAttempt();
    reconnect.reset();
    denied();
  }
  function failed(handlers: TransportHandlers) {
    endAttempt();
    cursor = undefined;
    const hadLink = open;
    open = false;
    for (const id of reads.keys()) abort(id);
    if (hadLink) handlers.onClose();
    if (sink !== handlers || stoppedByDenial) return;
    if (!lost) { lost = true; reached(false); }
    if (sink === handlers && wanted && !stoppedByDenial) reconnect.schedule(begin);
  }
  function begin() {
    const handlers = sink;
    if (!handlers || !wanted || attempt || stoppedByDenial) return;
    const current: Attempt = { controller: new AbortController() };
    attempt = current;
    void follow(handlers, current);
  }
  async function follow(handlers: TransportHandlers, current: Attempt) {
    const active = () => attempt === current && sink === handlers && !!wanted && !stoppedByDenial;
    try {
      while (active()) {
        const named = cursor ? wanted?.named : undefined;
        const demand = named?.grant ? { grant: named.grant, ...(named.fence && { fence: named.fence }) } : undefined;
        current.deadline = reconnect.timers.set(() => { if (active()) failed(handlers); }, WATCH_DEADLINE_MS);
        const raw = await request(demand ? "question-changes" : "changes", { cursor, ...(demand && { named: demand }) }, current.controller.signal) as {
          [enrolledTreeHeader]?: true; owner?: string; state?: string; page?: { cursor?: string; reset?: boolean; reconcile?: boolean; thread_ids?: string[]; named?: unknown };
        } | undefined;
        if (!active()) return;
        reconnect.timers.clear(current.deadline);
        current.deadline = undefined;
        if (raw?.owner !== endpoint) { failed(handlers); return; }
        if (raw.state === "sign_in_needed") { deny(); return; }
        const page = raw.page;
        if (raw.state !== "ready" || typeof page?.cursor !== "string" || !page.cursor || page.cursor.length > 1024
          || typeof page.reset !== "boolean" || typeof page.reconcile !== "boolean" || !Array.isArray(page.thread_ids) || page.thread_ids.length > 64
          || page.thread_ids.some(id => typeof id !== "string" || !id || id.length > 128)) { failed(handlers); return; }
        const baseline = cursor === undefined;
        const opening = !open;
        cursor = page.cursor;
        if (opening) {
          treeMode = baseline && raw[enrolledTreeHeader] === true;
          reconnect.reset();
          open = true;
          lost = false;
          handlers.onOpen();
          if (!active()) return;
          handlers.onFrame({ t: "hello", enrolled_owner: null, bridge_version: "", owner: { state: "connected", info: {
            instance_id: endpoint, protocol_version: 0, capabilities: treeMode ? ["history.window", ENROLLED_TREE] : ["history.window"],
          } } });
          if (!active()) return;
        }
        reached(true);
        if (!active()) return;
        if (!opening && !baseline && (page.reset || page.reconcile || page.thread_ids.length || demand)) {
          handlers.onEnrolledChanges?.({ baseline: false, reset: page.reset, reconcile: page.reconcile, threadIds: page.thread_ids,
            ...(demand && { named: { request: demand, result: page.named } }) });
        }
      }
    } catch {
      if (active()) failed(handlers);
    }
  }
  return {
    authorizeEachRead: true,
    flatThreadList: true,
    start(handlers) {
      sink = handlers;
      stoppedByDenial = false;
      lost = false;
      unwatchDenial = request.watchDenial?.(owner => { if (owner === endpoint && sink === handlers) deny(); });
    },
    stop() {
      const handlers = sink;
      sink = undefined;
      wanted = undefined;
      cursor = undefined;
      endAttempt();
      reconnect.reset();
      unwatchDenial?.();
      unwatchDenial = undefined;
      for (const id of reads.keys()) abort(id);
      if (open) handlers?.onClose();
      open = false;
    },
    send(frame: ClientFrame) {
      const handlers = sink;
      if (!handlers || stoppedByDenial) return false;
      if (frame.t === "watch") {
        const hadDemand = !!wanted;
        wanted = frame.list || frame.thread_ids.length > 0 || frame.named?.grant ? frame : undefined;
        if (!wanted) {
          endAttempt();
          reconnect.reset();
        } else if (!hadDemand) begin();
        return true;
      }
      if (!open) return false;
      if (frame.t === "cancel") { abort(frame.id); return true; }
      if (frame.t !== "call") return false;
      const args = frame.args as Record<string, unknown> | undefined;
      // The awaiting page is the Inbox rule, archived Threads included; the remote bridge reads it so.
      const tree = treeMode && frame.command === "thread.list" ? enrolledTreeQuery(args) : undefined;
      const route = tree ? { path: "thread-tree", body: tree } : frame.command === "thread.list" && args?.order === "created" && Object.keys(args).every(key => ["order", "limit", "cursor", "awaiting", "archived"].includes(key))
        && args.limit === 50 && (args.awaiting === undefined && args.archived === undefined || args.awaiting === "human" && args.archived === "include")
        ? { path: "thread-list", body: { cursor: args.cursor, ...(args.awaiting === "human" && { awaiting_human: true }) } }
        : frame.command === "history.window" && typeof args?.thread_id === "string" && args.before === 49 && args.after === 0 && args.excerpt_chars === 4000
          ? { path: "history", body: { thread_id: args.thread_id } } : undefined;
      if (!route) {
        queueMicrotask(() => { if (sink === handlers && open && !stoppedByDenial) handlers.onFrame({ t: "result", id: frame.id, error: { code: "unsupported", message: "Not available on the enrolled read route" } }); });
        return true;
      }
      const controller = new AbortController();
      const pending: { controller: AbortController; deadline?: unknown } = { controller };
      reads.set(frame.id, pending);
      const unavailable = () => handlers.onFrame({ t: "result", id: frame.id, error: { code: "unavailable", message: "Enrolled read unavailable" } });
      if (tree) pending.deadline = reconnect.timers.set(() => {
        if (reads.get(frame.id) !== pending) return;
        abort(frame.id);
        unavailable();
      }, WATCH_DEADLINE_MS);
      void request(route.path, route.body, controller.signal).catch(() => undefined).then(raw => {
        if (reads.get(frame.id) !== pending) return;
        reads.delete(frame.id);
        if (pending.deadline !== undefined) reconnect.timers.clear(pending.deadline);
        const reply = raw as { owner?: string; state?: string; page?: unknown } | undefined;
        if (reply?.owner === endpoint && reply.state === "sign_in_needed") { deny(); return; }
        else if (reply?.owner === endpoint && reply.state === "ready") {
          const result = tree ? enrolledTreePage(tree, reply.page) : reply.page;
          if (tree && !result) { unavailable(); return; }
          handlers.onFrame({ t: "result", id: frame.id, response: { protocol_version: 0, operation_id: "", ok: true, result } });
          return;
        }
        unavailable();
      });
      return true;
    },
  };
}

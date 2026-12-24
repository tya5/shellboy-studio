import type { NamedWatch } from "./named-request-cut";
import type { ClientFrame } from "./protocol";
import type { Transport, TransportHandlers } from "./transport";

export type EnrolledRequest = ((path: string, body: object, signal?: AbortSignal) => Promise<unknown>) & {
  watchDenial?: (notify: (owner: string) => void) => () => void;
};

export function enrolledTransport(endpoint: string, request: EnrolledRequest, denied: () => void): Transport {
  const reads = new Map<number, AbortController>();
  let unwatchDenial: (() => void) | undefined;
  let sink: TransportHandlers | undefined;
  let watch: AbortController | undefined;
  let cursor: string | undefined;
  let named: NamedWatch | undefined;
  let open = false;
  const unavailable = (handlers: TransportHandlers, controller: AbortController) => {
    if (watch !== controller || sink !== handlers) return;
    open = false;
    for (const id of reads.keys()) abort(id);
    handlers.onClose();
  };
  const follow = async (handlers: TransportHandlers, controller: AbortController) => {
    try {
      while (watch === controller && sink === handlers) {
        const demand = named?.grant ? { grant: named.grant, ...(cursor && named.fence && { fence: named.fence }) } : undefined;
        const raw = await request(demand ? "question-changes" : "changes", { cursor, ...(demand && { named: demand }) }, controller.signal) as {
          owner?: string; state?: string; page?: { cursor?: string; reset?: boolean; reconcile?: boolean; thread_ids?: string[]; named?: unknown };
        } | undefined;
        if (watch !== controller || sink !== handlers) return;
        if (raw?.owner !== endpoint) return unavailable(handlers, controller);
        if (raw.state === "sign_in_needed") { denied(); return; }
        const page = raw.page;
        if (raw.state !== "ready" || typeof page?.cursor !== "string" || !page.cursor || page.cursor.length > 1024
          || typeof page.reset !== "boolean" || typeof page.reconcile !== "boolean" || !Array.isArray(page.thread_ids) || page.thread_ids.length > 64
          || page.thread_ids.some(id => typeof id !== "string" || !id || id.length > 128)) return unavailable(handlers, controller);
        const baseline = cursor === undefined;
        cursor = page.cursor;
        if (baseline || page.reset || page.reconcile || page.thread_ids.length || demand) {
          handlers.onEnrolledChanges?.({ baseline, reset: page.reset, reconcile: page.reconcile, threadIds: page.thread_ids,
            ...(demand && { named: { request: demand, result: page.named } }) });
        }
      }
    } catch {
      unavailable(handlers, controller);
    } finally {
      if (watch === controller) watch = undefined;
    }
  };
  const abort = (id: number) => { reads.get(id)?.abort(); reads.delete(id); };
  return {
    authorizeEachRead: true,
    flatThreadList: true,
    start(handlers) {
      sink = handlers;
      unwatchDenial = request.watchDenial?.(owner => { if (owner === endpoint && sink === handlers) denied(); });
      open = true;
      handlers.onOpen();
      // The relay never grants the local IPC protocol or a reusable Core read cut.
      handlers.onFrame({ t: "hello", enrolled_owner: null, bridge_version: "", owner: { state: "connected", info: {
        instance_id: endpoint, protocol_version: 0, capabilities: ["history.window"],
      } } });
    },
    stop() {
      const handlers = sink;
      sink = undefined;
      watch?.abort();
      watch = undefined;
      cursor = undefined;
      named = undefined;
      unwatchDenial?.();
      unwatchDenial = undefined;
      for (const id of reads.keys()) abort(id);
      if (open) handlers?.onClose();
      open = false;
    },
    send(frame: ClientFrame) {
      const handlers = sink;
      if (!handlers || !open) return false;
      if (frame.t === "watch") {
        named = frame.named;
        if (!frame.list && frame.thread_ids.length === 0 && !named?.grant) {
          watch?.abort();
          watch = undefined;
        } else if (!watch) {
          watch = new AbortController();
          void follow(handlers, watch);
        }
        return true;
      }
      if (frame.t === "cancel") { abort(frame.id); return true; }
      if (frame.t !== "call") return false;
      const args = frame.args as Record<string, unknown> | undefined;
      // The awaiting page is the Inbox rule, archived Threads included; the remote bridge reads it so.
      const route = frame.command === "thread.list" && args?.order === "created" && Object.keys(args).every(key => ["order", "limit", "cursor", "awaiting", "archived"].includes(key))
        && args.limit === 50 && (args.awaiting === undefined && args.archived === undefined || args.awaiting === "human" && args.archived === "include")
        ? { path: "thread-list", body: { cursor: args.cursor, ...(args.awaiting === "human" && { awaiting_human: true }) } }
        : frame.command === "history.window" && typeof args?.thread_id === "string" && args.before === 49 && args.after === 0 && args.excerpt_chars === 4000
          ? { path: "history", body: { thread_id: args.thread_id } } : undefined;
      if (!route) {
        queueMicrotask(() => handlers.onFrame({ t: "result", id: frame.id, error: { code: "unsupported", message: "Not available on the enrolled read route" } }));
        return true;
      }
      const controller = new AbortController();
      reads.set(frame.id, controller);
      void request(route.path, route.body, controller.signal).then(raw => {
        if (reads.get(frame.id) !== controller) return;
        reads.delete(frame.id);
        const reply = raw as { owner?: string; state?: string; page?: unknown } | undefined;
        if (reply?.owner === endpoint && reply.state === "sign_in_needed") denied();
        else if (reply?.owner === endpoint && reply.state === "ready") {
          handlers.onFrame({ t: "result", id: frame.id, response: { protocol_version: 0, operation_id: "", ok: true, result: reply.page } });
          return;
        }
        handlers.onFrame({ t: "result", id: frame.id, error: { code: "unavailable", message: "Enrolled read unavailable" } });
      });
      return true;
    },
  };
}

import type { ClientFrame } from "./protocol";
import type { Transport, TransportHandlers } from "./transport";

export type EnrolledRequest = ((path: string, body: object, signal?: AbortSignal) => Promise<unknown>) & {
  watchDenial?: (notify: (owner: string) => void) => () => void;
};

export function enrolledTransport(endpoint: string, request: EnrolledRequest, denied: () => void): Transport {
  const reads = new Map<number, AbortController>();
  let unwatchDenial: (() => void) | undefined;
  let sink: TransportHandlers | undefined;
  const abort = (id: number) => { reads.get(id)?.abort(); reads.delete(id); };
  return {
    authorizeEachRead: true,
    start(handlers) {
      sink = handlers;
      unwatchDenial = request.watchDenial?.(owner => { if (owner === endpoint && sink === handlers) denied(); });
      handlers.onOpen();
      // An enrolled route has no Core epoch or watch feed. Scope the store to this transport lifetime.
      handlers.onFrame({ t: "hello", bridge_version: "", owner: { state: "connected", info: {
        instance_id: endpoint, protocol_version: 0, capabilities: ["history.window"],
      } } });
    },
    stop() {
      const handlers = sink;
      sink = undefined;
      unwatchDenial?.();
      unwatchDenial = undefined;
      for (const id of reads.keys()) abort(id);
      handlers?.onClose();
    },
    send(frame: ClientFrame) {
      const handlers = sink;
      if (!handlers) return false;
      if (frame.t === "watch") return true;
      if (frame.t === "cancel") { abort(frame.id); return true; }
      if (frame.t !== "call") return false;
      const args = frame.args as Record<string, unknown> | undefined;
      const route = frame.command === "thread.list" && args?.order === "created" && Object.keys(args).every(key => ["order", "limit", "cursor", "awaiting"].includes(key))
        && args.limit === 50 && (args.awaiting === undefined || args.awaiting === "human")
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

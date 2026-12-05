import { computed, signal } from "@preact/signals-core";
import type { OpError, Operations } from "../../data/src";
import type { Translate } from "./i18n";

type Request = { cwd: string; text: string };
export type AppRequest = { kind: "idle" } | { kind: "creating"; request: Request }
  | { kind: "sending"; request: Request; thread: string } | { kind: "failed" | "unconfirmed"; error: OpError; thread?: string };
type Event = { type: "start"; cwd: string; text: string } | { type: "created"; request: Request; thread: string }
  | { type: "sent"; request: Request } | { type: "refused"; request: Request; error: OpError };
export function transitionAppRequest(state: AppRequest, event: Event): AppRequest {
  if (event.type === "start") {
    const cwd = event.cwd.trim();
    return !cwd || !event.text.trim() || state.kind === "creating" || state.kind === "sending" || state.kind === "unconfirmed"
      ? state : { kind: "creating", request: { cwd, text: event.text } };
  }
  if ((state.kind !== "creating" && state.kind !== "sending") || state.request !== event.request) return state;
  if (event.type === "created") return state.kind === "creating" ? { kind: "sending", request: state.request, thread: event.thread } : state;
  if (event.type === "sent") return state.kind === "sending" ? { kind: "idle" } : state;
  return state.kind === "sending" ? { kind: "unconfirmed", error: event.error, thread: state.thread }
    : { kind: event.error.kind === "unconfirmed" ? "unconfirmed" : "failed", error: event.error };
}

export class AppRequests {
  private readonly state = signal<AppRequest>({ kind: "idle" });
  readonly view = computed<{ kind: "idle" | "sending" | "failed" | "unconfirmed"; message?: string }>(() => {
    const state = this.state.value;
    if (state.kind === "creating" || state.kind === "sending") return { kind: "sending" as const };
    if (state.kind === "idle") return state;
    const error = state.error.kind === "unconfirmed" ? this.translate()("work.cancelUnconfirmed", { id: state.error.operationId ?? "unknown" }) : state.error.message;
    return { kind: state.kind, message: state.thread ? `${state.thread}: ${error}` : error };
  });
  constructor(private readonly ops: Pick<Operations, "threadCreate" | "messageSend">, private readonly translate: () => Translate, private readonly open: (thread: string) => void) {}
  private advance(event: Event) { return this.state.value = transitionAppRequest(this.state.peek(), event); }
  async create(text: string, cwd: string) {
    const before = this.state.peek();
    const next = this.advance({ type: "start", cwd, text });
    if (before === next || next.kind !== "creating") return false;
    const { request } = next;
    const created = await this.ops.threadCreate({ cwd: request.cwd });
    if (!created.ok) { this.advance({ type: "refused", request, error: created.error }); return false; }
    const pending = this.advance({ type: "created", request, thread: created.value.thread_id });
    if (pending.kind !== "sending" || pending.request !== request) return false;
    const sent = await this.ops.messageSend({ thread_id: pending.thread, text: request.text });
    if (!sent.ok) { this.advance({ type: "refused", request, error: sent.error }); return false; }
    if (this.advance({ type: "sent", request }).kind !== "idle") return false;
    this.open(pending.thread);
    return true;
  }
}

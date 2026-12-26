import { refusalWords } from "./refusal-words";
import { batch, computed, signal } from "@preact/signals-core";
import type { OpError, Operations, OwnerView } from "../../data/src";
import type { DispatchHooks } from "../../data/src/operations";
import type { Translate } from "./i18n";

type Qualification = { owner: OwnerView; instance: string };
type Request = { cwd: string | undefined; text: string; qualification: Qualification };
export type AppRequestSettlement = { kind: "not_started" } | { kind: "accepted"; thread: string }
  | { kind: "failed" | "unconfirmed"; message: string; thread?: string } | { kind: "partial"; thread: string; message: string };

type Failure = { kind: "failed" | "unconfirmed"; error: OpError; thread?: string }
  | { kind: "partial"; error: OpError; thread: string };
type AppRequest = { kind: "idle" } | { kind: "creating"; request: Request }
  | { kind: "sending"; request: Request; thread: string } | { kind: "accepted"; thread: string } | Failure;
type Event = { type: "start"; cwd: string | undefined; text: string; qualification: Qualification | undefined } | { type: "created"; request: Request; thread: string; owner: OwnerView; ownerChanged: string }
  | { type: "sent"; request: Request; owner: OwnerView } | { type: "refused"; request: Request; error: OpError };
type Decision = { state: AppRequest; accepted?: { thread: string; navigate: boolean } };
function transitionAppRequest(state: AppRequest, event: Event): Decision {
  if (event.type === "sent") {
    if (state.kind !== "sending" || state.request !== event.request) return { state };
    return { state: { kind: "accepted", thread: state.thread },
      accepted: { thread: state.thread, navigate: state.request.qualification.owner === event.owner } };
  }
  return { state: nextState(state, event) };
}

function nextState(state: AppRequest, event: Exclude<Event, { type: "sent" }>): AppRequest {
  if (event.type === "start") {
    const cwd = event.cwd?.trim();
    return !event.qualification || (event.cwd !== undefined && !cwd) || !event.text.trim() || state.kind === "creating" || state.kind === "sending" || state.kind === "unconfirmed"
      ? state : { kind: "creating", request: { cwd, text: event.text, qualification: event.qualification } };
  }
  if ((state.kind !== "creating" && state.kind !== "sending") || state.request !== event.request) return state;
  if (event.type === "created") {
    if (state.kind !== "creating") return state;
    if (state.request.qualification.owner !== event.owner) return { kind: "partial", thread: event.thread,
      error: { kind: "not_applied", diagnosticText: event.ownerChanged } };
    return { kind: "sending", request: state.request, thread: event.thread };
  }
  const uncertain = event.error.kind === "unconfirmed" || event.error.kind === "invalid_response";
  if (state.kind === "sending") return { kind: uncertain ? "unconfirmed" : "partial", error: event.error, thread: state.thread };
  return { kind: uncertain ? "unconfirmed" : "failed", error: event.error };
}

export class AppRequests {
  private readonly state = signal<AppRequest>({ kind: "idle" });
  readonly view = computed(() => {
    const { kind } = this.state.value;
    return kind === "creating" || kind === "sending" ? "sending" : kind === "unconfirmed" ? "unconfirmed" : "ready";
  });
  private settlement(state: AppRequest): AppRequestSettlement {
    if (state.kind === "accepted") return state;
    if (!("error" in state)) return { kind: "not_started" };
    const t = this.translate();
    const error = state.error.kind === "unconfirmed" ? t("work.cancelUnconfirmed", { id: state.error.operationId ?? "unknown" }) : refusalWords(t, "draft.submit", state.error);
    if (state.kind === "partial") return { kind: "partial", thread: state.thread, message: error ? t("refusal.joinSentences", { left: t("apps.createPartial", { thread: state.thread }), right: error }) : t("apps.createPartial", { thread: state.thread }) };
    return { kind: state.kind, ...(state.thread && { thread: state.thread }),
      message: state.thread ? `${state.thread}: ${error}` : error };
  }
  constructor(private readonly ops: Pick<Operations, "threadCreate" | "messageSend">, private readonly owner: () => OwnerView, private readonly translate: () => Translate, private readonly open: (thread: string) => void) {}
  private advance(event: Event) {
    const out = transitionAppRequest(this.state.peek(), event);
    this.state.value = out.state;
    return out;
  }
  async create(text: string, cwd?: string): Promise<AppRequestSettlement> {
    const before = this.state.peek();
    const owner = this.owner();
    const instance = owner.state === "connected" ? owner.info.instance_id : null;
    const { state: next } = this.advance({ type: "start", cwd, text, qualification: instance ? { owner, instance } : undefined });
    if (before === next || next.kind !== "creating") return { kind: "not_started" };
    const { request } = next;
    const dispatch: DispatchHooks = { selectedInstance: request.qualification.instance,
      canSend: () => this.owner() === request.qualification.owner, onSent() {} };
    const created = await this.ops.threadCreate(request.cwd === undefined ? {} : { cwd: request.cwd }, undefined, dispatch);
    if (!created.ok) return this.settlement(this.advance({ type: "refused", request, error: created.error }).state);
    const { state: pending } = this.advance({ type: "created", request, thread: created.value.thread_id, owner: this.owner(), ownerChanged: this.translate()("apps.createOwnerChanged") });
    if (pending.kind !== "sending" || pending.request !== request) return this.settlement(pending);
    const sent = await this.ops.messageSend({ thread_id: pending.thread, text: request.text }, undefined, dispatch);
    if (!sent.ok) return this.settlement(this.advance({ type: "refused", request, error: sent.error }).state);
    return batch(() => {
      const { state, accepted } = this.advance({ type: "sent", request, owner: this.owner() });
      if (accepted?.navigate) this.open(accepted.thread);
      return this.settlement(state);
    });
  }
}

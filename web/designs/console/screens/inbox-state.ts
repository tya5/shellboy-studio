import { formatAge } from "../../../ui-core/src/format";
import type { OwnerScope } from "../../../ui-core/src/owner-connection";
import { answerErrorPointer } from "../../../data/src/typed-answer";
import type { PendingAdapter } from "../../../ui-core/src/pending";

type Answer = Awaited<ReturnType<PendingAdapter["answer"]>>;
export type InboxAction =
  | { type: "answer"; id: string; input: Parameters<PendingAdapter["answer"]>[1] }
  | { type: "cancel"; id: string }
  | { type: "recover"; id: string; withdraw: boolean };
export type InboxIntent = InboxAction | { type: "pick" | "discard"; id: string }
  | { type: "moreHuman" | "retryHuman" | "moreRecipients" } | { type: "moreGroup"; name: string };
type Request = { action: InboxAction };
export type InboxState = {
  owner?: OwnerScope;
  /** The data directory of the owner whose questions are shown (Studio issue 590). */
  directory?: string | undefined;
  picked?: string | undefined;
  current?: string | undefined;
  targetStatus?: TargetStatus | undefined;
  request?: Request | undefined;
  failure?: { id: string; kind: "work.cancelFailed" | "inbox.answerFailed"; error: Extract<Answer, { ok: false }>["error"]; field: string | undefined } | undefined;
};
type TargetStatus = "loading" | "partial" | "failed" | "unavailable";
type TargetRead = { id: string; humanIds: readonly string[]; status: TargetStatus };
type Event = { type: "visible"; ids: readonly string[]; target?: TargetRead | undefined } | { type: "pick"; id: string }
  | { type: "start"; action: InboxAction } | { type: "result"; request: Request; result: Answer | undefined }
  | { type: "discard" };

export function inboxAges(items: readonly { id: string; askedAt?: string | undefined }[], now: number) {
  return new Map(items.map(item => [item.id, formatAge(item.askedAt, now) ?? ""]));
}

/**
 * An owner change ends the request and its failure; the person's pick and the question they are answering stay
 * with their row (Studio issue 590). Only another data directory starts over.
 */
export function transitionInbox(previous: InboxState, owner: OwnerScope, directory: string | undefined, event: Event): InboxState {
  const state = previous.owner === owner ? previous
    : previous.owner !== undefined && previous.directory === directory ? { ...previous, owner, request: undefined, failure: undefined }
    : { owner, directory };
  switch (event.type) {
    case "visible": {
      const { ids, target } = event;
      if (target) {
        const current = target.humanIds.includes(target.id) ? target.id : undefined;
        const targetStatus = current === undefined ? target.status : undefined;
        return current === state.current && targetStatus === state.targetStatus ? state : { ...state, current, targetStatus };
      }
      const current = state.picked !== undefined && ids.includes(state.picked) ? state.picked
        : state.current !== undefined && ids.includes(state.current) ? state.current : ids[0];
      return current === state.current && state.targetStatus === undefined ? state : { ...state, current, targetStatus: undefined };
    }
    case "pick": return { ...state, picked: event.id };
    case "start": return state.request ? state : { ...state, request: { action: event.action }, failure: undefined };
    case "discard": return { ...state, failure: undefined };
    case "result": {
      if (state.request !== event.request) return state;
      const { action } = event.request;
      const failure = event.result && !event.result.ok ? {
        id: action.id,
        kind: action.type === "cancel" || action.type === "recover" && action.withdraw ? "work.cancelFailed" as const : "inbox.answerFailed" as const,
        error: event.result.error, field: answerErrorPointer(event.result.error),
      } : undefined;
      return { ...state, request: undefined, failure };
    }
  }
}

export function dispatchInboxAction(sink: Pick<PendingAdapter, "answer" | "cancel" | "recover">, action: InboxAction) {
  switch (action.type) {
    case "answer": return sink.answer(action.id, action.input);
    case "cancel": return sink.cancel?.(action.id);
    case "recover": return sink.recover?.(action.id);
  }
}

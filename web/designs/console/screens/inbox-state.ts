import { formatAge } from "../../../ui-core/src/format";
import type { OwnerScope } from "../../../ui-core/src/owner-connection";
import type { PendingAdapter } from "../../../ui-core/src/pending";
import { countFromCut, type CountCut } from "../../../ui-core/src/accepted-page";

export type InboxAction =
  | { type: "answer"; id: string; input: Parameters<PendingAdapter["answer"]>[1] }
  | { type: "cancel"; id: string };
export type InboxIntent = InboxAction | { type: "pick"; id: string; recipient?: string }
  | { type: "clearTarget" | "moreHuman" | "retryHuman" | "retryHandoff" | "moreRecipients" | "retryRecipients" } | { type: "moreGroup" | "retryGroup"; name: string };
export type InboxState = {
  owner?: OwnerScope;
  /** The data directory of the owner whose questions are shown (Studio issue 590). */
  directory?: string | undefined;
  picked?: string | undefined;
  current?: string | undefined;
};
type OpenStatus = "loading" | "partial" | "failed" | "unavailable";
/** `open`: the question to the person that the history entry names; the desktop's pick stays on it when the entry goes. */
type Event = { type: "visible"; ids: readonly string[]; open?: string | undefined } | { type: "pick"; id: string };

export function nextHumanQuestion(loaded: boolean | undefined, items: readonly { id: string }[], shown?: string) {
  if (!loaded || !items.length) return;
  const index = items.findIndex(item => item.id === shown);
  const next = items[(index + 1) % items.length]?.id;
  return next === shown ? undefined : next;
}

/**
 * The question a history entry names by its row, against that row's list. `absent`: the whole list does not hold it, nor did
 * one in this visit, so the entry names nothing. The first pages alone prove nothing: `partial`. A question that was shown
 * and then left the list is `unavailable`.
 */
export type RowStatus = "shown" | OpenStatus | "absent";
export function rowStatus(list: CountCut, failed: boolean, held: boolean, seen: boolean): RowStatus {
  if (held) return "shown";
  if (seen) return "unavailable";
  if (failed) return "failed";
  const settled = countFromCut(list, 0);
  return !settled ? "loading" : settled.exact ? "absent" : "partial";
}

export function inboxAges(items: readonly { id: string; askedAt?: string | undefined }[], now: number) {
  return new Map(items.map(item => [item.id, formatAge(item.askedAt, now) ?? ""]));
}

/**
 * The person's pick and the question they are answering stay with their row over an owner change (Studio issue 590).
 * Only another data directory starts over. A question's send and its failure belong to the question (`PendingAdapter`).
 */
export function transitionInbox(previous: InboxState, owner: OwnerScope, directory: string | undefined, event: Event): InboxState {
  const state = previous.owner === owner ? previous
    : previous.owner !== undefined && previous.directory === directory ? { ...previous, owner }
    : { owner, directory };
  switch (event.type) {
    case "visible": {
      const { ids, open } = event;
      const current = open ?? (state.picked !== undefined && ids.includes(state.picked) ? state.picked
        : state.current !== undefined && ids.includes(state.current) ? state.current : ids[0]);
      return current === state.current ? state : { ...state, current };
    }
    case "pick": return { ...state, picked: event.id };
  }
}

export function dispatchInboxAction(sink: Pick<PendingAdapter, "answer" | "cancel">, action: InboxAction) {
  switch (action.type) {
    case "answer": return sink.answer(action.id, action.input);
    case "cancel": return sink.cancel?.(action.id);
  }
}

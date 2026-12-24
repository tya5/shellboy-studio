import type { DefinitionAction, ShellDefinition } from "../../data/src/schedules";
import { lastAcceptedPage } from "./accepted-page";

type DefinitionActionState = {
  connected: boolean;
  /** The definitions were answered by an earlier instance of the same data directory (#603). */
  unconfirmed?: boolean;
  threadId?: string;
  facts?: { value?: ReadonlyMap<string, ShellDefinition>; stale: boolean; loading: boolean; error?: unknown };
};

export function definitionActionReason(state: DefinitionActionState, threadId: string, target: ShellDefinition | string) {
  if (!state.connected) return "activity.actionDisconnected";
  // Blocked where it is sent, without a caption, until this instance answers (#603).
  if (state.unconfirmed) return "unconfirmed";
  const { facts } = state;
  const current = lastAcceptedPage(facts)?.get(typeof target === "string" ? target : target.id);
  if (state.threadId !== threadId || !current
    || (typeof target !== "string" && current !== target)) return "activity.actionRefused";
}

/** An action emits an intent, never an optimistic edit of the accepted definitions. */
export function transitionDefinitionAction(state: DefinitionActionState, threadId: string, target: ShellDefinition | string, action: DefinitionAction) {
  const reason = definitionActionReason(state, threadId, target);
  if (reason) return { state, reason } as const;
  const id = typeof target === "string" ? target : target.id;
  return action === "start" || action === "stop"
    ? { state, command: { kind: "service", action, id } } as const
    : { state, command: { kind: "schedule", action, id } } as const;
}

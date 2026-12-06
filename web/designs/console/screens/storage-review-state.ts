import type { Outcome } from "../../../data/src";

export type Receipt = Outcome<Record<string, unknown>>;
export type ReviewAction = { kind: "remove"; space: string } | { kind: "run" | "revert" | "cancel" | "raw" };
export type Review =
  | { phase: "idle" }
  | { phase: "reviewing"; owner: object; evidence: object; action: ReviewAction; receipt?: Receipt }
  | { phase: "sending"; owner: object; action: ReviewAction }
  | { phase: "settled"; owner: object; receipt: Receipt };
export type ReviewEvent =
  | { type: "review"; owner: object; evidence: object; action: ReviewAction }
  | { type: "close" }
  | { type: "preview"; request: Review; receipt: Receipt }
  | { type: "confirm"; evidence: object; owner: object }
  | { type: "result"; request: Review; owner: object; receipt: Receipt };

export function reviewTransition(state: Review, event: ReviewEvent): Review {
  switch (event.type) {
    case "close": return state.phase === "reviewing" ? { phase: "idle" } : state;
    case "review": return state.phase === "sending" ? state : { phase: "reviewing", owner: event.owner, evidence: event.evidence, action: event.action };
    case "preview": return state === event.request && state.phase === "reviewing" ? { ...state, receipt: event.receipt } : state;
    case "confirm": return state.phase === "reviewing" && state.evidence === event.evidence && state.owner === event.owner ? { phase: "sending", owner: event.owner, action: state.action } : state;
    case "result": return state === event.request && state.phase === "sending"
      ? state.owner === event.owner ? { phase: "settled", owner: event.owner, receipt: event.receipt } : { phase: "idle" } : state;
  }
}

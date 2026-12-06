import type { OpError, Outcome } from "../../../data/src";

export type ManagedFacts = { instance?: string | null; owner?: object; allowed: boolean; bytes?: number; loading: boolean; error?: string };
type Attempt = { id: number; instance: string; owner?: object };
type Report = { instance: string; owner?: object; error?: OpError; refusals?: string[]; deferred?: boolean; truncated?: boolean; count?: number; removed?: number };
export type ManagedState = { sequence: number; selected?: string; selectedOwner?: object; request?: Attempt; report?: Report };
export type ManagedIntent = { type: "select" | "close" | "reclaim" };
export type ManagedEvent = ManagedIntent | { type: "result"; request: Attempt; result: Outcome<Record<string, unknown>> };
export const initManagedStorage = (): ManagedState => ({ sequence: 0 });

export function transitionManagedStorage(state: ManagedState, facts: ManagedFacts, event: ManagedEvent): ManagedState {
  switch (event.type) {
    case "select": return (!state.request || state.request.owner !== facts.owner) && facts.allowed && facts.instance ? { ...state, selected: facts.instance, selectedOwner: facts.owner, request: undefined, report: undefined } : state;
    case "close": return state.request ? state : { ...state, selected: undefined };
    case "reclaim": {
      if (state.request || !state.selected || !facts.allowed || facts.instance !== state.selected || facts.owner !== state.selectedOwner) return state;
      const id = state.sequence + 1;
      return { ...state, sequence: id, request: { id, instance: state.selected, owner: facts.owner }, report: undefined };
    }
    case "result": {
      const { request, result } = event;
      if (state.request !== request) return state;
      const next = { ...state, request: undefined, selected: undefined };
      if (facts.instance !== request.instance || facts.owner !== request.owner || !facts.allowed) return next;
      if (!result.ok) return { ...next, report: { instance: request.instance, owner: request.owner, error: result.error } };
      const value = result.value;
      const refusals = Array.isArray(value.managed_failures) ? value.managed_failures.flatMap(row =>
        Array.isArray(row) && typeof row[0] === "string" && typeof row[1] === "string" ? [`${row[0]}: ${row[1]}`] : []) : [];
      return { ...next, report: { instance: request.instance, owner: request.owner, refusals, count: typeof value.managed_failure_count === "number" ? value.managed_failure_count : undefined,
        removed: typeof value.managed_deleted_count === "number" ? value.managed_deleted_count : undefined, deferred: value.deferred === true, truncated: value.managed_details_truncated === true } };
    }
  }
}

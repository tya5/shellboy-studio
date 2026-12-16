import type { OpError, StudioStorageGroup, StudioStorageTotal, StudioStorageTotals } from "../../../data/src";

export type DeletableGroup = Exclude<StudioStorageGroup, "guides">;
type Selection = { group: DeletableGroup; total: StudioStorageTotal };
type ListRequest = { kind: "list"; id: number; epoch: number };
type DeleteRequest = { kind: "delete"; id: number; epoch: number; group: DeletableGroup };
type Request = ListRequest | DeleteRequest;
type Failure = { title: "studioStorage.failed" | "studioStorage.partial" | "studioStorage.unconfirmed"; reason: string };
export type StudioStorageState = {
  epoch: number; sequence: number; feedback: string; selection?: Selection;
  list?: ListRequest; deletion?: DeleteRequest; failure?: Failure;
};
export type StudioStorageIntent = { type: "select"; group: DeletableGroup } | { type: "close" | "delete" | "list" };
export type StudioStorageEvent = StudioStorageIntent | { type: "connection"; open: boolean }
  | { type: "result"; request: Request; error?: OpError };
export const initStudioStorage = (): StudioStorageState => ({ epoch: 0, sequence: 0, feedback: "" });

export const deleteAction = (total: StudioStorageTotal | null | undefined) => !total || total.reason ? { kind: "unavailable" } as const
  : total.count === 0 ? { kind: "empty" } as const : { kind: "ready", total } as const;

export function studioStorageReturnToOpener(total: StudioStorageTotal | null | undefined) {
  return deleteAction(total).kind !== "unavailable";
}

export function transitionStudioStorage(state: StudioStorageState, totals: StudioStorageTotals | null | undefined, event: StudioStorageEvent): StudioStorageState {
  switch (event.type) {
    case "connection": {
      const next = { ...state, epoch: state.epoch + 1, selection: undefined, list: undefined, deletion: undefined };
      return event.open ? transitionStudioStorage(next, totals, { type: "list" }) : next;
    }
    case "list": {
      // Retry uses the same bridge operation as the mount read.
      const id = state.sequence + 1;
      return { ...state, sequence: id, feedback: "", list: { kind: "list", id, epoch: state.epoch } };
    }
    case "select": {
      const action = deleteAction(totals?.[event.group]);
      return action.kind === "ready" ? { ...state, failure: undefined, selection: { group: event.group, total: action.total } } : state;
    }
    case "close": return { ...state, selection: undefined, failure: undefined };
    case "delete": {
      if (!state.selection || state.deletion) return state;
      const id = state.sequence + 1;
      return { ...state, sequence: id, deletion: { kind: "delete", id, epoch: state.epoch, group: state.selection.group } };
    }
    case "result": {
      const { request, error } = event;
      if (request.epoch !== state.epoch) return state;
      if (request.kind === "list") return state.list?.id === request.id
        ? { ...state, list: undefined, feedback: error?.message ?? "" } : state;
      if (state.deletion?.id !== request.id) return state;
      const confirmingGroup = state.selection?.group === request.group;
      if (!error) return { ...state, deletion: undefined, selection: confirmingGroup ? undefined : state.selection };
      if (!confirmingGroup) return { ...state, deletion: undefined, feedback: error.message };
      const code = error.kind === "bridge" ? error.code : error.kind;
      const title = code === "inventory_partially_removed" ? "studioStorage.partial"
        : code === "inventory_failed" || code === "busy" || code === "not_applied" || code === "not_connected"
          ? "studioStorage.failed" : "studioStorage.unconfirmed";
      return { ...state, deletion: undefined, failure: { title, reason: error.message } };
    }
  }
}

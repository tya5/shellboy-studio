import type { WorkItem } from "../../data/src/protocol";
import type { CoreWorkRead } from "../../data/src/store-work";
import { subjectState, type SubjectState } from "./accepted-page";

export interface CoreWorkView {
  readonly rows: readonly WorkItem[];
  readonly state: SubjectState;
  /** An accepted cut that stops before the end of the owner's list. */
  readonly partial: boolean;
}

/** Core settings' Work list: rows, Section state and the partial note, from the store's one read of it (Studio issue 674). */
export function coreWorkView({ snapshot, error, readable }: Pick<CoreWorkRead, "snapshot" | "error" | "readable">): CoreWorkView {
  const rows = snapshot?.rows ?? [], partial = !!snapshot && !snapshot.complete;
  const state = subjectState({ loaded: !!snapshot, firstLoading: true, error, emptyAllowed: !rows.length && !partial, readiness: readable ? "ready" : "unavailable" });
  return { rows, partial, state: state === "ready" && !rows.length ? "partial" : state };
}

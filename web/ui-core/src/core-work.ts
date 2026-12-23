import type { WorkItem } from "../../data/src/protocol";
import { subjectState, type SubjectState } from "./accepted-page";

/** The owner's Core-wide Work cut for one instance (`data.coreWork`'s snapshot). */
export type CoreWorkSnapshot = { readonly rows: readonly WorkItem[]; readonly complete: boolean };

export interface CoreWorkView {
  readonly rows: readonly WorkItem[];
  /** There is something to show: rows, a complete cut (an accepted empty) or a failure. */
  readonly shown: boolean;
  readonly state: SubjectState;
  /** An accepted cut that stops before the end of the owner's list. */
  readonly partial: boolean;
}

/** Core settings' Work list: rows, Section state and the partial note, from the accepted cut of the connected instance. */
export function coreWorkView(current: CoreWorkSnapshot | undefined, error: string | undefined): CoreWorkView {
  const rows = current?.rows ?? [];
  const complete = current?.complete === true;
  return { rows, shown: rows.length > 0 || complete || !!error, partial: !!current && !complete,
    state: subjectState({ loaded: rows.length > 0, firstLoading: !complete && !error, error: error || undefined, emptyAllowed: !rows.length, readiness: "ready" }) };
}

import type { ArtifactSelected, ArtifactSummary } from "../../../data/src";

export type ArtifactRequest = { readonly scope: object };
export type ArtifactRead<T> = { request: ArtifactRequest; result?: T | undefined } | undefined;
export type ArtifactEvent<T> = { type: "request" | "clear"; request: ArtifactRequest }
  | { type: "result"; request: ArtifactRequest; value: T };

/** Only the active request can publish a result or clear its feedback. */
export function transitionArtifactRead<T>(state: ArtifactRead<T>, event: ArtifactEvent<T>): ArtifactRead<T> {
  switch (event.type) {
    case "request": return { request: event.request };
    case "clear": return state?.request === event.request ? undefined : state;
    case "result": return state?.request === event.request ? { request: event.request, result: event.value } : state;
  }
}

export function artifactReadIn<T>(state: ArtifactRead<T>, scope: object): ArtifactRead<T> {
  return state?.request.scope === scope ? state : undefined;
}

export type VersionResult = ArtifactSelected | "refused";
export type ArtifactVersionState = { selection?: number | undefined; read?: ArtifactRead<VersionResult> };
export type ArtifactVersionEvent = ArtifactEvent<VersionResult> | { type: "select"; version: number | undefined };

export function transitionArtifactVersion(state: ArtifactVersionState, event: ArtifactVersionEvent): ArtifactVersionState {
  if (event.type === "select") return event.version === state.selection ? state : { selection: event.version };
  return { ...state, read: transitionArtifactRead(state.read, event) };
}

export function selectedArtifactVersion(state: ArtifactVersionState, scope: object, row: ArtifactSummary | undefined) {
  if (state.selection === undefined) return row?.latest;
  const result = artifactReadIn(state.read, scope)?.result;
  if (!result || result === "refused" || result.artifact_id !== row?.artifact_id || result.thread_id !== row.thread_id
      || result.version.version !== state.selection) return undefined;
  return result.version;
}

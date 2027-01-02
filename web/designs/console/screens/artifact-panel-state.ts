import type { ArtifactSelected, ArtifactSummary, ArtifactVersion } from "../../../data/src";

/** What a read is for, by its facts: a lost connection changes none of them. */
export type ArtifactRequest = { readonly scope: string };
export type ArtifactRead<T> = { request: ArtifactRequest; result?: T | undefined } | undefined;
export type ArtifactEvent<T> = { type: "request"; request: ArtifactRequest }
  | { type: "result"; request: ArtifactRequest; value: T };

/** Only the active request can publish a result; asking again for the same thing keeps what it gave. */
export function transitionArtifactRead<T>(state: ArtifactRead<T>, event: ArtifactEvent<T>): ArtifactRead<T> {
  switch (event.type) {
    case "request": return { request: event.request, result: artifactReadIn(state, event.request.scope)?.result };
    case "result": return state?.request === event.request ? { request: event.request, result: event.value } : state;
  }
}

export function artifactReadIn<T>(state: ArtifactRead<T>, scope: string): ArtifactRead<T> {
  return state?.request.scope === scope ? state : undefined;
}

export type VersionResult = ArtifactSelected | "refused";
/** The page of one artifact. `accepted` is the last version a selection's own reply gave, with the owner that gave it. */
export type ArtifactVersionState = { readonly page: string; readonly selection?: number | undefined;
  readonly accepted?: { readonly owner: string | undefined; readonly version: ArtifactVersion } | undefined; readonly read?: ArtifactRead<VersionResult> };
export type ArtifactVersionEvent = { type: "request"; request: ArtifactRequest }
  | { type: "result"; request: ArtifactRequest; owner: string | undefined; value: VersionResult } | { type: "select"; version: number | undefined };

export const artifactPage = (row: Pick<ArtifactSummary, "thread_id" | "artifact_id"> | undefined) => JSON.stringify([row?.thread_id, row?.artifact_id]);

/** An event of another artifact's page starts that page. */
export function transitionArtifactVersion(state: ArtifactVersionState, page: string, event: ArtifactVersionEvent): ArtifactVersionState {
  const own: ArtifactVersionState = state.page === page ? state : { page };
  // Back on the latest version, no earlier one waits to be shown again.
  if (event.type === "select") return event.version === own.selection ? own
    : { page, selection: event.version, accepted: event.version === undefined ? undefined : own.accepted };
  const read = transitionArtifactRead(own.read, event);
  const given = event.type === "result" && read?.request === event.request ? event.value : undefined;
  const fits = given && given !== "refused" && artifactPage(given) === page && given.version.version === own.selection;
  return { ...own, read, accepted: fits && event.type === "result" ? { owner: event.owner, version: given.version } : own.accepted };
}

/**
 * The version the page shows: the accepted one until the selected one is read, over a lost connection too. Nothing once
 * the selected one is refused, and nothing of another owner: an action on it would go to the new one.
 */
export function shownArtifactVersion(state: ArtifactVersionState, owner: string | undefined, scope: string, row: ArtifactSummary | undefined): ArtifactVersion | undefined {
  if (!row || state.page !== artifactPage(row) || state.selection === undefined) return row?.latest;
  const { selection, accepted } = state;
  if (!accepted) return artifactReadIn(state.read, scope)?.result === "refused" ? undefined : row.latest;
  if (accepted.owner !== owner) return undefined;
  return accepted.version.version !== selection && artifactReadIn(state.read, scope)?.result === "refused" ? undefined : accepted.version;
}

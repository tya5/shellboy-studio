import type { ArtifactSummary, ArtifactVersion } from "../../../data/src";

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

/**
 * The page of one artifact. `accepted` is the last earlier version a reply gave, with the owner that gave it. `asked` is
 * the version the person selected while it is not accepted: its request is out, or it was `refused`.
 */
export type ArtifactVersionState = { readonly page: string;
  readonly accepted?: { readonly owner: string | undefined; readonly version: ArtifactVersion } | undefined;
  readonly asked?: { readonly version: number; readonly request?: ArtifactRequest; readonly refused?: boolean | undefined } | undefined };
export type ArtifactVersionEvent = { type: "select"; version: number | undefined } | { type: "request"; request: ArtifactRequest }
  | { type: "result"; request: ArtifactRequest; owner: string | undefined; value: ArtifactVersion | "refused" };

export const artifactPage = (row: Pick<ArtifactSummary, "thread_id" | "artifact_id"> | undefined) => JSON.stringify([row?.thread_id, row?.artifact_id]);

/** The earlier version the person selected; none is the latest one. */
export const selectedArtifactVersion = ({ accepted, asked }: ArtifactVersionState) => asked?.version ?? accepted?.version.version;

/** An event of another artifact's page starts that page. */
export function transitionArtifactVersion(state: ArtifactVersionState, page: string, event: ArtifactVersionEvent): ArtifactVersionState {
  const own: ArtifactVersionState = state.page === page ? state : { page };
  const { accepted, asked } = own;
  switch (event.type) {
    case "select":
      if (event.version === selectedArtifactVersion(own)) return own;
      // Back on the latest version, no earlier one waits to be shown again.
      if (event.version === undefined) return { page };
      return { page, accepted, asked: event.version === accepted?.version.version ? undefined : { version: event.version } };
    case "request": {
      const version = selectedArtifactVersion(own);
      return version === undefined ? own : { page, accepted, asked: { version, request: event.request, refused: asked?.refused } };
    }
    case "result":
      if (!asked || asked.request !== event.request) return own;
      return event.value === "refused" ? { page, accepted, asked: { ...asked, refused: true } } : { page, accepted: { owner: event.owner, version: event.value } };
  }
}

/**
 * The version the page shows: the accepted one until the selected one is read, over a lost connection too. Nothing once
 * the selected one is refused, and nothing of another owner: an action on it would go to the new one.
 */
export function shownArtifactVersion({ accepted, asked }: ArtifactVersionState, owner: string | undefined, latest: ArtifactVersion | undefined): ArtifactVersion | undefined {
  if (asked?.refused) return undefined;
  return !accepted ? latest : accepted.owner === owner ? accepted.version : undefined;
}

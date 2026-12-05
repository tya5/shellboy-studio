import type { PathEntry, PathListing } from "../../../data/src";

export type PickerKind = "file" | "folder";
export type Selection = { path: string; folder: true } | (PathEntry & { folder: false });
export type SortKey = "name" | "modified" | "size";
type BrowseRequest = { sequence: number; owner: string; path?: string; hidden: boolean; resolveChoice: boolean };

export type CorePathState = {
  kind: PickerKind;
  owner?: string;
  sequence: number;
  request?: BrowseRequest;
  listing?: PathListing;
  typed?: string;
  staged?: Selection;
  hidden: boolean;
  filter: string;
  sort: { key: SortKey; descending: boolean };
  error?: string;
};

export type CorePathIntent =
  | { type: "browse"; path?: string; hidden?: boolean; resolveChoice?: boolean }
  | { type: "type"; value: string }
  | { type: "filter"; value: string }
  | { type: "sort"; key: SortKey }
  | { type: "stage"; selected: Selection }
  | { type: "choose"; selected?: Selection }
  | { type: "close" };

type Edit = Exclude<CorePathIntent, { type: "choose" | "close" | "browse" }>;
export type CorePathEvent = Edit
  | (Extract<CorePathIntent, { type: "browse" }> & { owner?: string })
  | { type: "listed"; request: BrowseRequest; owner?: string; listing: PathListing }
  | { type: "refused"; request: BrowseRequest; owner?: string; error: string }
  | { type: "retire" };

export function initCorePathPicker(kind: PickerKind, owner?: string): CorePathState {
  return { kind, owner, sequence: 0, hidden: false, filter: "all", sort: { key: "name", descending: false } };
}

export function matchesPathFilter(name: string, filter: string) {
  return filter === "all" || name.toLowerCase().endsWith(`.${filter}`);
}

export function pathChoice(state: CorePathState) {
  return state.typed === undefined && !state.request && !state.error ? state.staged : undefined;
}

export function choosePath(state: CorePathState, owner?: string, activated?: Selection) {
  if (!owner || owner !== state.owner || state.request || state.error) return undefined;
  return activated ?? pathChoice(state);
}

export function transitionCorePathPicker(state: CorePathState, event: CorePathEvent): CorePathState {
  switch (event.type) {
    case "browse": {
      if (!event.owner || event.owner !== state.owner) return state;
      const sequence = state.sequence + 1;
      const hidden = event.hidden ?? state.hidden;
      return { ...state, sequence, hidden, staged: undefined, error: undefined,
        request: { sequence, owner: event.owner, path: event.path, hidden, resolveChoice: event.resolveChoice ?? true } };
    }
    case "type": return { ...state, sequence: state.sequence + 1, request: undefined, typed: event.value, staged: undefined, error: undefined };
    case "filter": return { ...state, filter: event.value, staged: undefined };
    case "sort": return { ...state, sort: { key: event.key, descending: state.sort.key === event.key && !state.sort.descending } };
    case "stage": return { ...state, typed: undefined, staged: event.selected };
    case "retire": return { ...state, sequence: state.sequence + 1, request: undefined };
    case "listed":
    case "refused": {
      const pending = state.request;
      if (!pending || pending.sequence !== event.request.sequence || pending.owner !== event.request.owner || pending.owner !== event.owner) return state;
      if (event.type === "refused") return { ...state, request: undefined, error: event.error };
      const { listing } = event;
      const file = listing.file;
      const staged = !pending.resolveChoice ? undefined : state.kind === "folder"
        ? file === null ? { path: listing.directory, folder: true as const } : undefined
        : file && !file.folder && matchesPathFilter(file.name, state.filter) ? file : undefined;
      return { ...state, request: undefined, listing, typed: undefined, staged };
    }
  }
}

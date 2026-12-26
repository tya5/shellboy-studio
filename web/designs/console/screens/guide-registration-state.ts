import type { GuideSource, Outcome } from "../../../data/src";
import { errorMessage } from "../../../ui-core/src/model";

export type GuideEditor = { kind: "add" } | { kind: "remove"; source: GuideSource };
type Submission = { kind: "add"; name: string; path: string } | { kind: "remove"; source: GuideSource };
/** `editor` is the sheet the submission was sent from: its result changes that sheet only while it is still the open one (Studio 635). */
type Attempt = { id: number; instance: string; submission: Submission; editor: GuideEditor };
export type GuideSourcesState = {
  sequence: number; editor?: GuideEditor; name: string; nameEdited: boolean; path: string;
  browse: boolean; request?: Attempt;
  /** The last submission's failure: in the sheet it was sent from while that sheet is open, in the Guides section otherwise (Studio 635). */
  error?: ({ message: string } | { changed: true }) & { action: Submission["kind"]; editor: GuideEditor };
};
export type GuideSourceIntent = { type: "open"; editor: GuideEditor } | { type: "name" | "path"; value: string }
  | { type: "browse"; open: boolean } | { type: "close" | "save" };
export type GuideSourceEvent = GuideSourceIntent | { type: "interrupted"; message: string } | { type: "result"; request: Attempt; result: Outcome<{ kind: "accepted" | "removed" | "changed" }> };
export const initGuideSources = (): GuideSourcesState => ({ sequence: 0, name: "", nameEdited: false, path: "", browse: false });

/** The open sheet's own submission is running; another sheet's submission is not this sheet's (Studio 635). */
export const guideSheetPending = (state: GuideSourcesState) => !!state.editor && state.request?.editor === state.editor;
/** The failure the open sheet draws as its own; any other failure belongs to the Guides section. */
export const guideSheetError = (state: GuideSourcesState) => state.editor && state.error?.editor === state.editor ? state.error : undefined;

export function guideCanSave(state: GuideSourcesState) {
  return !!state.editor && !state.request && (state.editor.kind === "remove" || !!(state.name.trim() && state.path.trim()));
}

export function transitionGuideSources(state: GuideSourcesState, instance: string | null | undefined, event: GuideSourceEvent): GuideSourcesState {
  switch (event.type) {
    case "open": return event.editor.kind === "add"
      ? { ...state, editor: event.editor, name: "", nameEdited: false, path: "", error: undefined }
      : { ...state, editor: event.editor, error: undefined };
    case "name": return { ...state, name: event.value, nameEdited: true };
    case "path": return { ...state, path: event.value, name: state.nameEdited ? state.name : event.value.trim().split(/[/\\]/).filter(Boolean).at(-1) ?? "" };
    case "browse": return { ...state, browse: event.open };
    // Closing never stops a sent submission; its result still arrives (Studio 635).
    case "close": return { ...state, editor: undefined, browse: false, error: guideSheetError(state) ? undefined : state.error };
    case "interrupted": {
      const request = state.request;
      if (!request) return state;
      const next = { ...state, request: undefined };
      return request.submission.kind === "add" ? { ...next, error: { action: "add", editor: request.editor, message: event.message } }
        : next.editor === request.editor ? transitionGuideSources(next, instance, { type: "close" }) : next;
    }
    case "save": {
      const editor = state.editor;
      if (!instance || !editor || !guideCanSave(state)) return state;
      const submission: Submission = editor.kind === "add" ? { kind: "add", name: state.name.trim(), path: state.path } : editor;
      const id = state.sequence + 1;
      return { ...state, sequence: id, request: { id, instance, submission, editor }, error: guideSheetError(state) ? undefined : state.error };
    }
    case "result": {
      const { request, result } = event;
      if (state.request?.id !== request.id || request.instance !== instance) return state;
      const next = { ...state, request: undefined };
      const failure = { action: request.submission.kind, editor: request.editor };
      if (!result.ok) return { ...next, error: { message: errorMessage(result.error), ...failure } };
      if (result.value.kind === "changed") return { ...next, error: { changed: true, ...failure } };
      return next.editor === request.editor ? transitionGuideSources(next, instance, { type: "close" }) : next;
    }
  }
}

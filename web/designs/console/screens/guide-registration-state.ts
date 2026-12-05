import type { GuideSource, Outcome } from "../../../data/src";
import { errorMessage } from "../../../ui-core/src/model";

export type GuideEditor = { kind: "add" } | { kind: "remove"; source: GuideSource };
type Submission = { kind: "add"; name: string; path: string } | { kind: "remove"; source: GuideSource };
type Attempt = { id: number; instance: string; submission: Submission };
export type GuideSourcesState = {
  instance: string; sequence: number; editor?: GuideEditor; name: string; nameEdited: boolean; path: string;
  browse: boolean; request?: Attempt; error?: { message: string } | { changed: true };
};
export type GuideSourceIntent = { type: "open"; editor: GuideEditor } | { type: "name" | "path"; value: string }
  | { type: "browse"; open: boolean } | { type: "close" | "save" };
export type GuideSourceEvent = GuideSourceIntent | { type: "result"; request: Attempt; result: Outcome<{ kind: "accepted" | "removed" | "changed" }> };
export const initGuideSources = (instance: string): GuideSourcesState => ({ instance, sequence: 0, name: "", nameEdited: false, path: "", browse: false });

export function guideCanSave(state: GuideSourcesState) {
  return !!state.editor && !state.request && (state.editor.kind === "remove" || !!(state.name.trim() && state.path.trim()));
}

export function transitionGuideSources(state: GuideSourcesState, instance: string | null | undefined, event: GuideSourceEvent): GuideSourcesState {
  if (instance !== state.instance) return state;
  switch (event.type) {
    case "open": return event.editor.kind === "add"
      ? { ...state, editor: event.editor, name: "", nameEdited: false, path: "" }
      : { ...state, editor: event.editor };
    case "name": return { ...state, name: event.value, nameEdited: true };
    case "path": return { ...state, path: event.value, name: state.nameEdited ? state.name : event.value.trim().split(/[/\\]/).filter(Boolean).at(-1) ?? "" };
    case "browse": return { ...state, browse: event.open };
    case "close": return state.request ? state : { ...state, editor: undefined, browse: false, error: undefined };
    case "save": {
      const editor = state.editor;
      if (!editor || !guideCanSave(state)) return state;
      const submission: Submission = editor.kind === "add" ? { kind: "add", name: state.name.trim(), path: state.path } : editor;
      const id = state.sequence + 1;
      return { ...state, sequence: id, request: { id, instance, submission }, error: undefined };
    }
    case "result": {
      const { request, result } = event;
      if (state.request?.id !== request.id || request.instance !== instance) return state;
      const next = { ...state, request: undefined };
      if (!result.ok) return { ...next, error: { message: errorMessage(result.error) } };
      if (result.value.kind === "changed") return { ...next, error: { changed: true } };
      return transitionGuideSources(next, instance, { type: "close" });
    }
  }
}

type ServeRequest = { id: number; instance: string };
export type GuideServeState = { sequence: number; request?: ServeRequest; line?: string };
export type GuideServeEvent = { type: "read"; instance: string } | { type: "retire" }
  | { type: "result"; request: ServeRequest; value?: { instance: string; line: string } };
export function transitionGuideServe(state: GuideServeState, event: GuideServeEvent): GuideServeState {
  switch (event.type) {
    case "read": {
      const id = state.sequence + 1;
      return { ...state, sequence: id, request: { id, instance: event.instance } };
    }
    case "retire": return { ...state, request: undefined };
    case "result": {
      if (state.request?.id !== event.request.id || state.request.instance !== event.request.instance) return state;
      const line = event.value?.instance === event.request.instance ? event.value.line : state.line;
      return { ...state, request: undefined, line };
    }
  }
}

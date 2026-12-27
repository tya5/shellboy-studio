import type { FeedbackClaim } from "../../../ui-core/src/band-feedback";
import type { RightPanelTab } from "../../../ui-core/src/model";
import type { SettingsDestination } from "./ThreadSettingsPanel";

export type ShellStopTarget = { executionId: string; command: string; report?: FeedbackClaim };
export type ConversationSurfaceState = {
  destination?: SettingsDestination;
  sheetLabel?: string;
  shellStop?: ShellStopTarget;
};
type DestinationScope = { instance?: string; thread: string | undefined; tab: RightPanelTab };

export function qualifiedSettingsDestination(destination: SettingsDestination | undefined, scope: DestinationScope) {
  return scope.tab === "thread" && destination?.instance === scope.instance && destination?.thread === scope.thread ? destination : undefined;
}

export type ConversationSurfaceIntent =
  | { type: "destination"; destination: SettingsDestination | undefined }
  | { type: "consume"; destination: SettingsDestination }
  | ({ type: "scope" } & DestinationScope)
  | { type: "sheet-label"; label: string | undefined }
  | { type: "shell-stop"; target: ShellStopTarget | undefined };

export function transitionConversationSurface(state: ConversationSurfaceState, event: ConversationSurfaceIntent): ConversationSurfaceState {
  switch (event.type) {
    case "destination":
      return state.destination === event.destination ? state : { ...state, destination: event.destination };
    case "consume":
      return state.destination === event.destination ? { ...state, destination: undefined } : state;
    case "scope": {
      const destination = qualifiedSettingsDestination(state.destination, event);
      return destination === state.destination ? state : { ...state, destination };
    }
    case "sheet-label":
      return state.sheetLabel === event.label ? state : { ...state, sheetLabel: event.label };
    case "shell-stop":
      return state.shellStop === event.target ? state : { ...state, shellStop: event.target };
  }
}

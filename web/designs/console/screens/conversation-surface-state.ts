import type { SettingsDestination } from "./ThreadSettingsPanel";

export type ShellStopTarget = { executionId: string; command: string };
export type ConversationSurfaceState = {
  destination?: SettingsDestination;
  sheetLabel?: string;
  shellStop?: ShellStopTarget;
};
export type ConversationSurfaceIntent =
  | { type: "destination"; destination: SettingsDestination | undefined }
  | { type: "consume"; destination: SettingsDestination }
  | { type: "scope"; thread: string | undefined; settings: boolean }
  | { type: "sheet-label"; label: string | undefined }
  | { type: "shell-stop"; target: ShellStopTarget | undefined };

export function transitionConversationSurface(state: ConversationSurfaceState, event: ConversationSurfaceIntent): ConversationSurfaceState {
  switch (event.type) {
    case "destination":
      return state.destination === event.destination ? state : { ...state, destination: event.destination };
    case "consume":
      return state.destination === event.destination ? { ...state, destination: undefined } : state;
    case "scope":
      return state.destination && (!event.settings || state.destination.thread !== event.thread)
        ? { ...state, destination: undefined } : state;
    case "sheet-label":
      return state.sheetLabel === event.label ? state : { ...state, sheetLabel: event.label };
    case "shell-stop":
      return state.shellStop === event.target ? state : { ...state, shellStop: event.target };
  }
}

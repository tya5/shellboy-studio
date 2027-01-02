import { createContext } from "preact";
import type { ViewportAnchor, ViewportCut, ViewportPlanner } from "../../../ui-core/src/viewport-planner";

export interface MountedViewport {
  readonly cut: ViewportCut;
  readonly anchor: ViewportAnchor | undefined;
  readonly nodeIds: readonly (string | undefined)[];
  readonly branchBoundaries: readonly (readonly [number, string | undefined])[];
  readonly historyStarts: readonly (number | undefined)[];
  readonly ordinals: readonly (number | undefined)[];
  readonly spacers: readonly { from: number; to: number; node: HTMLDivElement }[];
}
export interface SlotMeasurement {
  readonly boundaries: readonly HTMLElement[];
  height(): number | undefined;
}

export interface ConversationViewport {
  readonly planner: ViewportPlanner;
  readonly scope: object;
  readonly measurementContext?: object | undefined;
  readonly publication: object;
  readonly fallback: number;
  readonly focusedKey: string | undefined;
  /** The row whose film or sound plays. */
  readonly playingKey: string | undefined;
  readonly anchor?: (() => ViewportAnchor | undefined) | undefined;
  commit: (viewport: MountedViewport | undefined) => void;
  mount: (key: string, element: HTMLElement | null, measurement?: SlotMeasurement) => void;
}
export const conversationViewport = createContext<ConversationViewport | undefined>(undefined);

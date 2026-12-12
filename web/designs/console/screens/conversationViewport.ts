import { createContext } from "preact";
import type { ViewportCut, ViewportPlanner } from "../../../ui-core/src/viewport-planner";

export interface MountedViewport {
  readonly cut: ViewportCut;
  readonly nodeIds: readonly (string | undefined)[];
  readonly ordinals: readonly (number | undefined)[];
  readonly spacers: readonly { from: number; to: number; node: HTMLDivElement }[];
}
export interface ConversationViewport {
  readonly planner: ViewportPlanner;
  readonly scope: object;
  readonly publication: object;
  readonly fallback: number;
  readonly focusedKey: string | undefined;
  commit: (viewport: MountedViewport | undefined) => void;
  mount: (key: string, element: HTMLElement | null) => void;
}
export const conversationViewport = createContext<ConversationViewport | undefined>(undefined);

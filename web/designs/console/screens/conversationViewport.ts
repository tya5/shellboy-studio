import { createContext } from "preact";
import type { ViewportGeometry } from "../../../ui-core/src/viewport-geometry";

export interface MountedViewport {
  geometry: ViewportGeometry;
  reconcile: (range: readonly [number, number]) => void;
  acceptedCount: number;
  nodeIds: readonly (string | undefined)[];
  ordinals: readonly (number | undefined)[];
  spacers: readonly { from: number; to: number; node: HTMLDivElement }[];
}
export interface ConversationViewport {
  top: number;
  range: (geometry: ViewportGeometry, top: number, acceptedCount: number) => readonly [number, number];
  following: boolean;
  fallback: number;
  focusedKey: string | undefined;
  commit: (viewport: MountedViewport | undefined) => void;
  mount: (key: string, element: HTMLElement | null) => void;
}
export const conversationViewport = createContext<ConversationViewport | undefined>(undefined);

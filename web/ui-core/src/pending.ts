// Presentation-neutral inbox contract; the production adapter lives in the data layer.
export type { PendingItem, PendingAdapter } from "../../data/src/human-inbox";
export { HUMAN_RETAINED } from "../../data/src/human-inbox";
import { signal } from "@preact/signals-core";
import type { PendingAdapter } from "../../data/src/human-inbox";
export const noPending: PendingAdapter = {
  items: signal([]),
  canAct: signal(false),
  answer: async () => ({ ok: false, error: { kind: "bridge", code: "not_available", diagnosticText: "human inbox unavailable" } }),
};

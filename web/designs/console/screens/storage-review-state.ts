import { indexRequeueValues, type IndexRequeue } from "../../../data/src/operations";
import { signal } from "@preact/signals-core";
import type { IndexFacts } from "../../../ui-core/src/resources";
import type { CleanupResult, Outcome } from "../../../data/src";

export type Receipt = Outcome<CleanupResult>;
export type ReviewAction = { kind: "remove"; space: string } | { kind: "run" | "revert" } | { kind: "raw" } | { kind: "managed" };
export type Evidence = { owner: object; index?: string };
export type PreviewRequest = Evidence & { action: ReviewAction };
export type Attempt = PreviewRequest & { mode: "apply" | "cancel"; requeue?: IndexRequeue };
export const indexStates = ["ready", "running", "failed", "already_int8", "empty", "low_room", "low_disk", "no_active_index", "no_retained_source"] as const;

export type IndexPreview =
  | { kind: "remove"; removable: boolean; vectorBytes?: number; blocked?: string }
  | { kind: "run" | "revert"; state?: typeof indexStates[number]; requeue?: IndexRequeue;
      addedBytes?: number; missingSegments?: number; canCancel: boolean };
export type IndexPreviewReceipt = Outcome<IndexPreview>;
type Review = { request: PreviewRequest; preview?: IndexPreviewReceipt; expired?: true };
export type ReviewState = { open: boolean; review?: Review; attempt?: Attempt; result?: { owner: object; receipt: Receipt; action: ReviewAction; mode: Attempt["mode"] } };
export type ReviewEvent =
  | { type: "open" | "close" }
  | { type: "review"; request: PreviewRequest }
  | { type: "retire-review"; request: PreviewRequest }
  | { type: "expire-index-review"; request: PreviewRequest }
  | { type: "preview"; request: PreviewRequest; receipt: IndexPreviewReceipt }
  | { type: "confirm"; request: PreviewRequest; current: Evidence; mode: Attempt["mode"] }
  | { type: "result"; attempt: Attempt; owner: object; receipt: Receipt };

export const matchesEvidence = (a: Evidence, b: Evidence) => a.owner === b.owner && a.index === b.index;
/** Counts and publication identity do not change action or paid-revert eligibility. */
export function indexReviewKey(facts: IndexFacts): string {
  const spaces = facts.spaces.map(({ id, retained, selected }) => JSON.stringify([id, retained, selected])).sort();
  return JSON.stringify([facts.conversion?.phase, facts.conversion?.failed, facts.paused, facts.autoHistory, spaces]);
}

const count = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
const member = <T extends string>(items: readonly T[], v: unknown) => items.find(item => item === v);

export function indexPreview(action: Exclude<ReviewAction, { kind: "raw" | "managed" }>, receipt: Outcome<Record<string, unknown>>): IndexPreviewReceipt {
  if (!receipt.ok) return receipt;
  const v = receipt.value;
  return { ok: true, value: action.kind === "remove"
    ? { kind: "remove", removable: v.removable === true, vectorBytes: count(v.vector_payload_bytes_freed), blocked: typeof v.blocked_by === "string" ? v.blocked_by : undefined }
    : { kind: action.kind, state: member(indexStates, v.state), requeue: member(indexRequeueValues, v.requeue),
        addedBytes: count(v.added_vector_payload_bytes), missingSegments: count(v.missing_segments),
        canCancel: (v.state === "running" || v.state === "failed") && typeof v.conversion === "object"
          && v.conversion !== null && "phase" in v.conversion && v.conversion.phase === "copy" } };
}

export function canConfirm(review: Review, mode: Attempt["mode"]): boolean {
  if (review.request.action.kind === "raw" || review.request.action.kind === "managed") return mode === "apply";
  const v = review.preview?.ok ? review.preview.value : undefined;
  if (!v || v.kind !== review.request.action.kind) return false;
  if (mode === "cancel") return v.kind === "run" && v.canCancel;
  if (v.kind === "remove") return v.removable;
  if (v.kind === "revert") return v.state === "ready" && v.requeue !== undefined;
  return v.state === "ready" || v.state === "failed";
}

export function reviewTransition(state: ReviewState, event: ReviewEvent): ReviewState {
  switch (event.type) {
    case "open": return { ...state, open: true };
    case "close": return { ...state, open: false, review: undefined };
    case "review": return !state.open || state.attempt ? state : { ...state, review: { request: event.request }, result: undefined };
    case "retire-review": return state.review?.request === event.request ? { ...state, review: undefined } : state;
    case "expire-index-review": return state.review?.request === event.request && !state.review.expired
      ? { ...state, review: { request: event.request, expired: true } } : state;
    case "preview": return state.review?.request === event.request && !state.review.expired ? { ...state, review: { request: event.request, preview: event.receipt } } : state;
    case "confirm": {
      const v = state.review?.preview?.ok ? state.review.preview.value : undefined;
      const requeue = v?.kind === "revert" ? v.requeue : undefined;
      return state.review?.request === event.request && matchesEvidence(event.request, event.current) && !state.review.expired && canConfirm(state.review, event.mode)
      ? { ...state, review: undefined, attempt: { ...event.request, mode: event.mode, ...(requeue && { requeue }) } } : state;
    }
    case "result": return state.attempt !== event.attempt ? state : { ...state, attempt: undefined,
      result: event.attempt.owner === event.owner ? { owner: event.owner, receipt: event.receipt, action: event.attempt.action, mode: event.attempt.mode } : state.result };
  }
}

export class StorageReviewSession {
  readonly state = signal<ReviewState>({ open: false });
  accept(event: ReviewEvent): ReviewState {
    return this.state.value = reviewTransition(this.state.peek(), event);
  }
  admitsSend(attempt: Attempt, current: Evidence): boolean {
    return this.state.peek().attempt === attempt && matchesEvidence(attempt, current);
  }
}

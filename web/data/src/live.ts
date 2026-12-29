// Live model text preview (Shellboy #243 E3; events-and-external-protocol 2.5, client rule).
//
// The bridge forwards the owner's unsaved text as `live` frames (one per Thread, only what this
// tab has not seen) and `live_end` (no text is held for the Thread any more). The text is a
// lossy preview: never saved, never a source of truth, and the saved message replaces it.
//
//  * a new `attempt_id` or `gap: true` discards the preview first, then deltas are appended;
//  * offsets count Unicode scalar values of the attempt, reasoning included. A delta that starts
//    past what is held, or a preview that starts partway, is shown as incomplete, never patched;
//  * `live_end` keeps the text; exact public ownership resolution belongs to the handoff ledger;
//  * deltas are applied at once but published to the signal once per `schedule` tick (the app
//    passes an animation frame), so a burst of frames is one render.

import { signal, type ReadonlySignal } from "@preact/signals-core";

export type PreviewDiscardReason =
  | "gap"
  | "resync"
  | "owner_restarted"
  | "owner_unreachable"
  | "connection_closed"
  | "saved"
  | "ended";

export type Preview =
  | { kind: "none"; discarded?: PreviewDiscardReason }
  | {
      kind: "live";
      attemptId: string;
      /** Ordinary (not reasoning) text so far. */
      text: string;
      /** Text before or inside it was missed: the start, a gap, or the bound. Say so. */
      incomplete: boolean;
      /** The attempt ended; waiting for the saved message. */
      ending: boolean;
    };

export interface LiveDelta {
  offset: number;
  reasoning: boolean;
  text: string;
}

export interface LiveFrame {
  attempt_id: string;
  reply_id?: string;
  /** Core's placement of the reply, valid only at `position.revision` (#538). */
  position?: import("./protocol").ReplyPosition;
  /** The placement moved after this frame's cut; a later frame carries the new one. */
  position_superseded?: boolean;
  input_through_node_id?: string | null;
  input_operation_id?: string;
  gap: boolean;
  deltas: LiveDelta[];
}

export const NO_PREVIEW: Preview = { kind: "none" };

export type Schedule = (callback: () => void, lifetime?: AbortSignal) => void;

/** Default tick: end of the current task burst. The app replaces it with an animation frame. */
export const microtaskSchedule: Schedule = (callback) => {
  void Promise.resolve().then(callback);
};

const scalars = (text: string): number => {
  let n = 0;
  for (const _ of text) n++;
  return n;
};
const dropScalars = (text: string, count: number): string => Array.from(text).slice(count).join("");

export class LiveText {
  private readonly sig = signal<Preview>(NO_PREVIEW);
  readonly preview: ReadonlySignal<Preview> = this.sig;

  private attempt: string | undefined;
  private text = "";
  private end = 0;
  private started = false;
  private incomplete = false;
  private ending = false;
  private queued?: AbortController;

  constructor(private readonly schedule: Schedule) {}

  /** A `live` frame. */
  apply(frame: LiveFrame, admit: (before: string, additional: string) => boolean): void {
    if (frame.attempt_id !== this.attempt || frame.gap) {
      this.attempt = frame.attempt_id;
      this.text = "";
      this.end = 0;
      this.started = false;
      this.incomplete = frame.gap;
      this.ending = false;
    }
    for (const d of frame.deltas) {
      const length = scalars(d.text);
      if (this.started && d.offset + length <= this.end) continue; // already held
      let text = d.text;
      if (!this.started) {
        if (d.offset > 0) this.incomplete = true;
      } else if (d.offset > this.end) {
        this.incomplete = true;
      } else if (d.offset < this.end) {
        text = dropScalars(text, this.end - d.offset);
      }
      this.started = true;
      this.end = d.offset + length;
      if (!d.reasoning && text) {
        if (admit(this.text, text)) this.text += text;
        else this.incomplete = true;
      }
    }
    this.ending = false;
    this.publishLater();
  }

  /** A `live_end` frame: no text is held. Keep what is shown until the saved message arrives. */
  finish(): void {
    if (this.attempt === undefined) return;
    this.ending = true;
    this.publishNow();
  }

  /** Whether the preview waits for the saved message. */
  get isEnding(): boolean {
    return this.attempt !== undefined && this.ending;
  }

  discard(reason: PreviewDiscardReason): void {
    this.cancelPublication();
    this.attempt = undefined;
    this.text = "";
    this.end = 0;
    this.started = false;
    this.incomplete = false;
    this.ending = false;
    this.sig.value = { kind: "none", discarded: reason };
  }

  cancelPublication(): void { this.queued?.abort(); this.queued = undefined; }

  flush(): void { if (this.queued) this.publishNow(); }

  private publishNow(): void {
    if (this.attempt === undefined) return;
    this.sig.value = {
      kind: "live",
      attemptId: this.attempt,
      text: this.text,
      incomplete: this.incomplete,
      ending: this.ending,
    };
  }

  private publishLater(): void {
    if (this.queued) return;
    const lifetime = this.queued = new AbortController();
    this.schedule(() => {
      if (lifetime.signal.aborted) return;
      this.queued = undefined;
      this.publishNow();
    }, lifetime.signal);
  }
}

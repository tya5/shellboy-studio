import { readMoreOutputs } from "./outputs-more";
import type { ArtifactSummary, AttachmentDetails, Page } from "./protocol";
import { signal, type ReadonlySignal } from "@preact/signals-core";
import type { OpError, Outcome } from "./errors";
import { acceptOutputsWindow, appendOutputs, applyOutputsDelta, type OutputsCut, type OutputsDelta, type OutputsWindow } from "./outputs-cut";
import { Cancel } from "./operations";

type Event = { seq: number; change: OutputsDelta };
type Kind = "artifacts" | "attachments";
type Continuation = { cursor?: string; advanced?: boolean; loading?: boolean; error?: OpError };
type State = { cut?: OutputsCut; loading: boolean; error?: OpError; continuation?: Record<Kind, Continuation> };
type ReadMore = {
  artifacts(cursor: string | undefined, cancel: Cancel): Promise<Outcome<Page<ArtifactSummary>>>;
  attachments(cursor: string | undefined, cancel: Cancel): Promise<Outcome<Page<AttachmentDetails>>>;
};
type Read = (cancel: Cancel) => Promise<Outcome<OutputsWindow>>;
const MAX_PENDING_EVENTS = 64;

function cutSequence(cursor: string, instance: string): number | undefined {
  try {
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(
      atob(cursor.replace(/-/g, "+").replace(/_/g, "/")), byte => byte.charCodeAt(0),
    )));
    if (value.v === 1 && value.instance_id === instance && Number.isSafeInteger(value.seq) && value.seq >= 0) return value.seq;
  } catch { /* Never accept an unfenced window. */ }
}

/** One owner and Thread. The watch must already cover the window read. */
export class OutputsObservation {
  private readonly publication = signal<State>({ loading: false });
  readonly state: ReadonlySignal<State> = this.publication;
  private request?: Cancel;
  private acceptedSeq = -1;
  private pending: Event[] = [];
  private lostAt = -1;

  private readonly paging = new Map<Kind, { cancel: Cancel; removed: Set<string> }>();

  constructor(private readonly instance: string, private readonly read: Read, private readonly readMore?: ReadMore) {}

  async more(kind: Kind): Promise<void> {
    const state = this.publication.peek(), part = state.continuation?.[kind];
    if (!state.cut || state.loading || !part?.cursor || this.paging.has(kind) || !this.readMore) return;
    const cursor = part.cursor, cancel = new Cancel(), removed = new Set<string>();
    this.paging.set(kind, { cancel, removed });
    this.publishMore(kind, { ...part, loading: true, error: undefined });
    if (kind === "artifacts") await this.loadMore(kind, cursor, cancel, removed, this.readMore.artifacts, row => row.artifact_id);
    else await this.loadMore(kind, cursor, cancel, removed, this.readMore.attachments, row => row.attachment_id);
  }

  private publishMore(kind: Kind, part: Continuation, cut = this.publication.peek().cut): void {
    const state = this.publication.peek();
    if (state.continuation) this.publication.value = { ...state, cut, continuation: { ...state.continuation, [kind]: part } };
  }

  private async loadMore<K extends Kind, Row extends OutputsCut[K]["items"][number]>(kind: K, cursor: string, cancel: Cancel, removed: Set<string>,
    read: (cursor: string | undefined, cancel: Cancel) => Promise<Outcome<Page<Row>>>, key: (row: Row) => string): Promise<void> {
    const result = await readMoreOutputs(kind, cursor, () => !cancel.cancelled, value => read(value, cancel));
    if (this.paging.get(kind)?.cancel !== cancel) return;
    this.paging.delete(kind);
    const state = this.publication.peek();
    if (!state.cut || !state.continuation) return;
    const old = state.continuation[kind];
    if (!result.ok) {
      const expired = result.error.kind === "owner" && result.error.code === "cursor_expired";
      this.publishMore(kind, { ...old, loading: false, error: expired ? undefined : result.error });
      return;
    }
    const next = result.value.next_cursor;
    if (next === cursor) {
      this.publishMore(kind, { ...old, loading: false, error: { kind: "invalid_response", message: "Repeated Outputs cursor" } });
      return;
    }
    const section = state.cut[kind] as { items: readonly Row[]; complete: boolean };
    this.publishMore(kind, { cursor: next, advanced: true }, { ...state.cut,
      [kind]: appendOutputs(section, result.value.items, key, removed, next === undefined),
    });
  }

  private cancelMore(): void {
    for (const [kind, { cancel }] of this.paging) {
      cancel.cancel();
      const part = this.publication.peek().continuation?.[kind];
      if (part) this.publishMore(kind, { ...part, loading: false });
    }
    this.paging.clear();
  }

  receive(event: Event): void {
    if (event.seq <= this.acceptedSeq) return;
    if (event.change.kind === "complete") for (const [kind, page] of this.paging) {
      for (const edit of event.change[kind]) if (!edit.item) page.removed.add(edit.key);
      if (page.removed.size > MAX_PENDING_EVENTS) { this.cancelMore(); break; }
    }
    if (this.request) {
      if (event.change.kind === "lost" || this.pending.length === MAX_PENDING_EVENTS) {
        this.lostAt = Math.max(this.lostAt, event.seq);
        this.pending = [];
      } else this.pending.push(event);
      return;
    }
    const cut = this.publication.peek().cut;
    if (event.change.kind === "lost" || !cut) {
      this.lostAt = Math.max(this.lostAt, event.seq);
      this.refresh();
    } else {
      this.acceptedSeq = event.seq;
      this.publication.value = { ...this.publication.peek(), cut: applyOutputsDelta(cut, event.change), loading: false };
    }
  }

  /** Initial read, scope loss, or reattachment after loss. Keep the prior display. */
  refresh(): void {
    if (this.request) return;
    this.cancelMore();
    const cancel = new Cancel();
    this.request = cancel;
    this.publication.value = { ...this.publication.peek(), loading: true, error: undefined };
    void this.settle(cancel);
  }

  suspend(): void {
    const cancel = this.request;
    this.request = undefined;
    this.pending = [];
    cancel?.cancel();
    this.cancelMore();
    this.publication.value = { ...this.publication.peek(), loading: false };
  }

  private async settle(cancel: Cancel): Promise<void> {
    const result = await this.read(cancel);
    if (this.request !== cancel) return;
    this.request = undefined;
    const previous = this.publication.peek();
    const prior = previous.cut;
    if (!result.ok) {
      this.pending = [];
      this.publication.value = { ...previous, loading: false, error: result.error };
      return;
    }
    const seq = cutSequence(result.value.changeCursor, this.instance);
    if (seq === undefined || seq < this.acceptedSeq) {
      this.pending = [];
      this.publication.value = { ...previous, loading: false, error: { kind: "invalid_response", message: "Invalid Outputs change cursor" } };
      return;
    }
    if (this.lostAt > seq) {
      this.refresh();
      return;
    }
    let cut = acceptOutputsWindow(result.value, prior);
    this.acceptedSeq = seq;
    for (const { seq, change } of this.pending) {
      if (seq <= this.acceptedSeq || change.kind !== "complete") continue;
      cut = applyOutputsDelta(cut, change);
      this.acceptedSeq = seq;
    }
    this.pending = [];
    this.lostAt = -1;
    this.publication.value = { cut, loading: false, continuation: {
      artifacts: previous.continuation?.artifacts.advanced ? previous.continuation.artifacts : { cursor: result.value.artifactCursor },
      attachments: previous.continuation?.attachments.advanced ? previous.continuation.attachments : { cursor: result.value.attachmentCursor },
    } };
  }
}

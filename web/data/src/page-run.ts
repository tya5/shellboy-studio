import { type BoundThread, type ThreadContext } from "./owner-context";
import { LIST_READ_SCOPE, ReadCharge, ReadLease, valueBytes } from "./read-cache";
import { batch, signal, type ReadonlySignal } from "@preact/signals-core";
import type { Cancel } from "./operations";
import { type ShellboyData, type Handle } from "./store";
import type { Page } from "./protocol";
import type { Outcome, OpError } from "./errors";

type Coverage = "complete" | "partial";
type LoadedPage<T, H> = { page: Page<T>; header?: H; coverage?: Coverage };
type Load<T, H> = (cursor: string | undefined, cancel: Cancel, lease: ReadLease) => Promise<Outcome<LoadedPage<T, H>>>;
import { continuationRefused, followTransport, ReadLifecycle, readActivity, type Accepted, type NamedDisplayLease, type ReadResult, type ReadIntent, type Request } from "./read-lifecycle";
/** `paged` holds the keys continuation pages delivered; other rows came from exact edits. */
type Cut<T, H> = { items: T[]; header?: H; coverage?: Coverage; cursors: Set<string>; paged: Set<string | number> };
/**
 * What one accepted read delivered: a first page, and the keys of the rows its own pages brought. A read proves only
 * those rows (Studio issue 602); it is evidence of that acceptance, passed with it and not kept in the cut (Studio issue 628).
 */
export type AcceptedRead = { firstPage: boolean; brought: ReadonlySet<string | number> };
/**
 * `keep`: an owner-wide run (`observeOwner`, or the Inbox's `observe` with `keep`). Its cut stays over a new
 * instance of the same data directory and over a rebinding of the run, published as `stale` (unconfirmed)
 * until the new owner's first page replaces it (Studio issue 590); nothing acts on an unconfirmed row.
 * `rebinds`: the caller binds the run again on every owner announcement and every resync, and that binding starts
 * the read; the transport only cancels reads, or empties the run for another data directory.
 */
type Session<T, H> = { context?: ThreadContext; load: Load<T, H>; watch?: Handle; attachOwnerWatch?: () => Handle; stopTransport?: () => void; resumable: boolean; displayOnly: boolean; keep: boolean; rebinds: boolean; refs?: number };
/** `continuationRefused`: the lifecycle refuses More on this cut (unconfirmed, no confirming read in flight; Studio #668). */
type Section<T, H> = { context?: ThreadContext; items: readonly T[]; header?: H; coverage?: Coverage; cursor?: string; loading: boolean; loadingMore?: boolean; refreshing?: boolean; error?: OpError; unavailable?: boolean; complete?: boolean; loaded?: boolean; transportReady?: boolean; emptyAllowed?: boolean; signInNeeded?: boolean; stale?: boolean; continuationRefused?: boolean };
/** The connection is lost, or a continuation or refresh runs. */
function pageReadBlock(page: Pick<Section<unknown, unknown>, "transportReady" | "loadingMore" | "refreshing">): "unavailable" | "busy" | undefined {
  if (page.transportReady === false) return "unavailable";
  if (page.loadingMore || page.refreshing) return "busy";
}
/** The same admission rule backs the visible continuation and its request: the lifecycle's own answer (Studio #668). */
export function pageContinuationBlock(page: Pick<Section<unknown, unknown>, "transportReady" | "loadingMore" | "refreshing" | "continuationRefused">): "unavailable" | "busy" | undefined {
  if (page.transportReady === false || page.continuationRefused) return "unavailable";
  return pageReadBlock(page);
}

/** A qualified Thread or an owner-wide hint source. */
export type HintSource = ThreadContext | ((notify: () => void) => Handle);

/** The store members a page run reads through (Studio 558 step 12: a screen-typed store passes). */
export type PageRunStore = Pick<ShellboyData, "binding" | "reads" | "watchHints" | "observePageTransport" | "retainedBudget"> & Partial<Pick<ShellboyData, "authorizeEachRead">>;

/** Whether a Thread's accepted rows outlive a lost connection (`retain-on-disconnect`) or end with it. */
type Transport = "session" | "retain-on-disconnect";

/** One visible section. Each hint rebuilds the loaded prefix before publishing it. */
export class PageRun<T, H = never> {
  private readonly stateSignal = signal<Section<T, H>>({ items: [], loading: false, unavailable: false, emptyAllowed: false });
  /** Rows, header and completeness belong to the last accepted cut, not the current read. */
  readonly state: ReadonlySignal<Section<T, H>> = this.stateSignal;
  private session?: Session<T, H>;
  private crossing?: ReadCharge;

  private readonly lifecycle = new ReadLifecycle<Cut<T, H>>(state => {
    const activity = readActivity(state, value => value.coverage !== "partial" && this.isEmpty(value.items)), cut = state.cut, session = this.session;
    const section: Section<T, H> = { ...activity, context: session?.context, items: cut?.value.items ?? [],
      header: cut?.value.header, coverage: cut?.value.coverage, cursor: cut?.cursor, complete: cut?.complete, loaded: !!cut, error: state.failure?.error,
      // Keep the accepted cut visible on failure; only lifecycle retirement drops it.
      unavailable: state.failure?.error !== undefined || state.mode.readiness === "unavailable" || this.data.authorizeEachRead === true && cut?.unconfirmed === true,
      transportReady: session ? state.mode.readiness === "ready" : undefined, signInNeeded: state.mode.readiness === "denied",
      stale: cut?.unconfirmed === true, continuationRefused: continuationRefused(state) };
    this.stateSignal.value = section;
  });

  constructor(private readonly data: PageRunStore, private readonly key: (row: T) => string | number,
    private readonly invalidContinuation: string, private readonly onAccepted?: (cut: Section<T, H>, read: AcceptedRead) => void,
    private readonly isEmpty: (items: readonly T[]) => boolean = items => items.length === 0,
    private readonly retainOnRelease?: { extra?(): unknown; evicted?(): void }) {}

  observe(hints: HintSource, load: Load<T, H>, kind: { keep?: boolean; rebinds?: boolean; transport?: Transport } = {}): () => void {
    // A kept run outlives an owner change; for another data directory it empties and reads again.
    if (typeof hints === "function") return this.observeBound({ load, resumable: kind.keep === true, displayOnly: false, keep: kind.keep === true, rebinds: kind.rebinds === true }, hints);
    return this.data.binding.thread(hints, thread => this.observeThread(thread, load, true, kind.transport === "retain-on-disconnect"), () => {
      throw new Error("Page observer requires its Thread owner");
    });
  }

  /** Identical reads on a Thread entry share one retained cut and one hint subscription. */
  share(context: ThreadContext, load: Load<T, H>, observeHints = true, transport: Transport = "session"): () => void {
    const resumable = transport === "retain-on-disconnect";
    return this.data.binding.thread(context, thread => {
      let session = this.session;
      if (!session?.refs || session.context?.threadId !== thread.threadId) {
        this.observeThread(thread, load, observeHints, resumable);
        session = this.session!;
        session.refs = 0;
      }
      session.refs++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (this.session === session && --session.refs! === 0) this.close();
      };
    }, () => { throw new Error("Page observer requires its Thread owner"); });
  }

  observeOwner(hints: (notify: () => void) => Handle, load: Load<T, H>): () => void {
    const session: Session<T, H> = { load, resumable: true, displayOnly: true, keep: true, rebinds: false };
    session.attachOwnerWatch = () => hints(this.notify(session));
    return this.observeBound(session);
  }

  private observeThread(context: BoundThread, load: Load<T, H>, observeHints = true, resumable = false): () => void {
    return this.observeBound({ context, load, resumable, displayOnly: false, keep: false, rebinds: false },
      observeHints ? notify => this.data.watchHints(context.threadId, notify) : undefined);
  }

  private notify(session: Session<T, H>) {
    return (kind?: "owner" | "data") => {
      if (this.session === session && kind !== "owner") void this.request("hint");
    };
  }

  private observeBound(session: Session<T, H>, hints?: (notify: (kind?: "owner" | "data") => void) => Handle | undefined): () => void {
    this.releaseBinding();
    this.session = session;
    let binding = true;
    session.stopTransport = this.data.observePageTransport(event => {
      if (this.session !== session) return;
      if (binding) {
        binding = false;
        this.lifecycle.dispatch({ type: "demand", newScope: true, keep: session.keep, available: event !== "unavailable", request: this.plan(session, "hint") });
        return;
      }
      // The binding decides only whether the run ends; what stays shown and what is asked is the one mapping (Studio #668).
      const ends = session.rebinds ? event === "owner-moved" : !session.resumable && (event === "owner-replaced" || event === "owner-moved");
      if (ends) this.close();
      else if (!session.rebinds || event === "unavailable") {
        this.lifecycle.dispatch(followTransport(event, this.plan(session, "hint"), { keep: session.keep, unconfirmOnLoss: this.data.authorizeEachRead }));
      }
    });
    if (this.session === session) session.watch = session.attachOwnerWatch?.() ?? hints?.(this.notify(session));
    return () => { if (this.session === session) this.close(); };
  }

  private releaseBinding(): void {
    const session = this.session;
    this.session = undefined;
    this.holdCrossing(undefined);
    session?.stopTransport?.();
    session?.watch?.close();
  }

  close(): void { this.releaseBinding(); this.lifecycle.dispatch({ type: "retire" }); }
  deny(): void { this.releaseBinding(); this.lifecycle.dispatch({ type: "retire", denied: true }); }
  cool(requalify = false): void {
    const session = this.session;
    batch(() => {
      this.holdCrossing(undefined);
      this.lifecycle.dispatch({ type: "cool", request: requalify && session ? this.plan(session, "restart") : undefined });
    });
    if (session?.attachOwnerWatch) {
      session.watch?.close();
      session.watch = undefined;
    }
  }
  resume(intent: "hint" | "reconcile" = "reconcile", rejoinRetained = false): boolean {
    const session = this.session;
    if (!session || this.lifecycle.state.mode.attachment !== "cooled") return false;
    this.lifecycle.dispatch({ type: "warm", request: rejoinRetained && this.lifecycle.state.cut ? undefined : this.plan(session, intent) });
    if (this.session === session) {
      session.watch ??= session.attachOwnerWatch?.();
    }
    return true;
  }
  reread(): void { void this.request("restart", true); }
  /** Read the loaded pages again, keeping their depth; a read already running is cancelled and its result dropped. */
  rereadKept(): void { void this.request("reconcile", true); }
  /** Edit accepted rows without consulting the cache; the cursor stays as accepted. */
  applyExact(revise: (items: readonly T[]) => readonly T[]): boolean {
    return batch(() => this.lifecycle.reviseNamed(cut => {
      const items = revise(cut.items);
      if (items === cut.items) return cut;
      const value = { ...cut, items: [...items] };
      this.lifecycle.state.cut?.namedDisplay?.resize(value);
      return value;
    }));
  }

  holdCrossing(unit: unknown): void {
    if (unit === undefined) { this.crossing?.close(); this.crossing = undefined; }
    else if (this.crossing) this.crossing.resize(valueBytes(unit));
    else this.crossing = ReadCharge.pinned(this.data.retainedBudget, valueBytes(unit));
  }

  private cutBytes(value: Cut<T, H>, extra?: unknown): number {
    return valueBytes([value, [...value.cursors], [...value.paged], extra]);
  }

  private retainedCutLease(value: Cut<T, H>): NamedDisplayLease<Cut<T, H>> {
    const hold = ReadCharge.pinned(this.data.retainedBudget, this.cutBytes(value));
    return {
      close: () => hold.close(),
      warm: () => { hold.warm(); hold.resize(this.cutBytes(value)); },
      cool: evicted => {
        hold.resize(this.cutBytes(value, this.retainOnRelease?.extra?.()));
        hold.cool(() => { this.retainOnRelease?.evicted?.(); evicted(); });
      },
      resize: next => { value = next; hold.resize(this.cutBytes(next)); },
    };
  }

  reconcile(): void {
    if (pageReadBlock(this.state.peek())) void this.request("hint");
    else void this.request("reconcile");
  }
  more(): Promise<void> { return this.request("more"); }
  refresh(): Promise<void> { return this.request("restart"); }
  refreshPrefix(): Promise<void> { return this.request("reconcile"); }

  private async request(intent: ReadIntent, replace = false): Promise<void> {
    const session = this.session;
    if (!session) return;
    await this.lifecycle.request(intent, this.plan(session, intent).execute, { replace });
  }

  private plan(session: Session<T, H>, intent: ReadIntent): Request<Cut<T, H>> {
    return { intent, execute: (cancel, cut) => this.load(session, intent, cancel, cut) };
  }

  /** Decode and accumulate provisional pages; only the machine may accept the result. */
  private async load(session: Session<T, H>, intent: ReadIntent, cancel: Cancel, cut?: Accepted<Cut<T, H>>): Promise<ReadResult<Cut<T, H>>> {
    const lease = new ReadLease(true, session.displayOnly);
    const off = cancel.add(() => lease.close());
    const append = intent === "more";
    let items = append ? [...cut!.value.items] : [];
    const paged = new Set(append ? cut!.value.paged : []);
    const brought = new Set<string | number>();
    const cursors = new Set(append ? cut!.value.cursors : []);
    let cursor = append ? cut?.cursor : undefined;
    let header = append ? cut?.value.header : undefined;
    let coverage: Coverage | undefined;
    let depth = 0, transferred = false;
    const limit = intent === "hint" || intent === "reconcile" ? cut?.depth ?? 1 : 1;
    try {
      if (intent === "restart" || intent === "reconcile") this.data.reads.invalidate(session.context?.threadId ?? LIST_READ_SCOPE);
      for (let i = 0; i < limit; i++) {
        if (cursor !== undefined) cursors.add(cursor);
        const result = await session.load(cursor, cancel, lease);
        if (cancel.cancelled || this.session !== session) return { kind: "cancelled" };
        if (!result.ok) return result.error.kind === "cancelled" ? { kind: "cancelled" } : { kind: "failed", error: result.error };
        depth++;
        const { page } = result.value;
        if (i === 0 && !append) header = result.value.header;
        cursor = page.next_cursor;
        if ((cursor !== undefined && cursors.has(cursor)) || page.items.some(row => paged.has(this.key(row)))) {
          return { kind: "failed", error: { kind: "invalid_response", diagnosticText: this.invalidContinuation } };
        }
        // Exact edits may already hold rows past the paged ones; the page takes their place.
        const reached = new Set(page.items.map(this.key));
        let last = items.length - 1;
        while (last >= 0 && !paged.has(this.key(items[last]!))) last--;
        items = [...items.slice(0, last + 1), ...page.items, ...items.slice(last + 1).filter(row => !reached.has(this.key(row)))];
        for (const key of reached) { paged.add(key); brought.add(key); }
        coverage = result.value.coverage;
        if (cursor === undefined) break;
      }
      transferred = !this.retainOnRelease;
      const value = { items, header, coverage, cursors, paged };
      const read: AcceptedRead = { firstPage: !append, brought };
      const displayed = cut?.namedDisplay;
      const namedDisplay = displayed ?? (this.retainOnRelease ? this.retainedCutLease(value) : undefined);
      return { kind: "accepted", value, cursor, complete: cursor === undefined,
        depth: (append ? cut!.depth : 0) + depth,
        namedDisplay,
        leases: namedDisplay ? (displayed ? [] : [namedDisplay]) : [lease],
        replace: append || displayed ? "none" : "all",
        commit: displayed && (() => { displayed.warm(); displayed.resize(value); }),
        afterPublish: this.onAccepted && (() => this.onAccepted?.(this.stateSignal.peek(), read)) };
    } finally { off(); if (!transferred) lease.close(); }
  }
}

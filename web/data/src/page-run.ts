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
import { ReadLifecycle, readActivity, type Accepted, type ReadResult, type ReadIntent, type Request } from "./read-lifecycle";
/** `paged` holds the keys continuation pages delivered; other rows came from exact edits. */
type Cut<T, H> = { items: T[]; header?: H; coverage?: Coverage; cursors: Set<string>; paged: Set<string | number>; firstPage: boolean };
type Session<T, H> = { context?: ThreadContext; load: Load<T, H>; watch?: Handle; attachOwnerWatch?: () => Handle; stopTransport?: () => void; resumable: boolean; displayOnly: boolean; refs?: number };
type Section<T, H> = { context?: ThreadContext; items: readonly T[]; header?: H; coverage?: Coverage; cursor?: string; loading: boolean; loadingMore?: boolean; refreshing?: boolean; error?: OpError; unavailable?: boolean; complete?: boolean; loaded?: boolean; transportReady?: boolean; emptyAllowed?: boolean; signInNeeded?: boolean };
/** The same admission rule backs the visible continuation and its request. */
export function pageContinuationBlock(page: Pick<Section<unknown, unknown>, "transportReady" | "loadingMore" | "refreshing">): "unavailable" | "busy" | undefined {
  if (page.transportReady === false) return "unavailable";
  if (page.loadingMore || page.refreshing) return "busy";
}

/** A qualified Thread or an owner-wide hint source. */
export type HintSource = ThreadContext | ((notify: () => void) => Handle);

/** One visible section. Each hint rebuilds the loaded prefix before publishing it. */
export class PageRun<T, H = never> {
  private readonly stateSignal = signal<Section<T, H>>({ items: [], loading: false, unavailable: false, emptyAllowed: false });
  /** Rows, header and completeness belong to the last accepted cut, not the current read. */
  readonly state: ReadonlySignal<Section<T, H>> = this.stateSignal;
  private session?: Session<T, H>;

  private readonly lifecycle = new ReadLifecycle<Cut<T, H>>((state, accepted) => {
    const activity = readActivity(state, value => value.coverage !== "partial" && this.isEmpty(value.items)), cut = state.cut, session = this.session;
    const section: Section<T, H> = { ...activity, context: session?.context, items: cut?.value.items ?? [],
      header: cut?.value.header, coverage: cut?.value.coverage, cursor: cut?.cursor, complete: cut?.complete, loaded: !!cut, error: state.error,
      // Keep the accepted cut visible on failure; only lifecycle retirement drops it.
      unavailable: state.error !== undefined || state.mode.readiness === "unavailable",
      transportReady: session ? state.mode.readiness === "ready" : undefined, signInNeeded: state.mode.readiness === "denied" };
    this.stateSignal.value = section;
    if (accepted) this.onAccepted?.(section, accepted.firstPage);
  });

  constructor(private readonly data: ShellboyData, private readonly key: (row: T) => string | number,
    private readonly invalidContinuation: string, private readonly onAccepted?: (cut: Section<T, H>, firstPage: boolean) => void,
    private readonly isEmpty: (items: readonly T[]) => boolean = items => items.length === 0) {}

  observe(hints: HintSource, load: Load<T, H>): () => void {
    if (typeof hints === "function") return this.observeBound({ load, resumable: false, displayOnly: false }, hints);
    return this.data.binding.thread(hints, thread => this.observeThread(thread, load), () => {
      throw new Error("Page observer requires its Thread owner");
    });
  }

  /** Identical reads on a Thread entry share one retained cut and one hint subscription. */
  share(context: ThreadContext, load: Load<T, H>, observeHints = true, transport: "session" | "retain-on-disconnect" = "session"): () => void {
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
    const session: Session<T, H> = { load, resumable: true, displayOnly: true };
    session.attachOwnerWatch = () => hints(this.notify(session));
    return this.observeBound(session);
  }

  private observeThread(context: BoundThread, load: Load<T, H>, observeHints = true, resumable = false): () => void {
    return this.observeBound({ context, load, resumable, displayOnly: false },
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
        this.lifecycle.dispatch({ type: "demand", newScope: true, available: event !== "unavailable", request: this.plan(session, "hint") });
      } else if (event === "unavailable") this.lifecycle.dispatch({ type: "cancel", unavailable: true });
      else if (event === "owner-replaced" && !session.resumable) this.close();
      else this.lifecycle.dispatch({ type: "ready", replaced: event === "owner-replaced", request: this.plan(session, "hint") });
    });
    if (this.session === session) session.watch = session.attachOwnerWatch?.() ?? hints?.(this.notify(session));
    return () => { if (this.session === session) this.close(); };
  }

  private releaseBinding(): void {
    const session = this.session;
    this.session = undefined;
    session?.stopTransport?.();
    session?.watch?.close();
  }

  close(): void { this.releaseBinding(); this.lifecycle.dispatch({ type: "retire" }); }
  deny(): void { this.releaseBinding(); this.lifecycle.dispatch({ type: "retire", denied: true }); }
  cool(): void {
    const session = this.session;
    this.lifecycle.dispatch({ type: "cool" });
    if (session?.attachOwnerWatch) {
      session.watch?.close();
      session.watch = undefined;
    }
  }
  resume(intent: "hint" | "reconcile" = "reconcile"): boolean {
    const session = this.session;
    if (!session || this.lifecycle.state.mode.attachment !== "cooled") return false;
    this.lifecycle.dispatch({ type: "warm", request: this.plan(session, intent) });
    if (this.session === session) {
      session.watch ??= session.attachOwnerWatch?.();
    }
    return true;
  }
  reread(): void { void this.request("restart", true); }
  coolExact(): void { this.lifecycle.coolNamed(); }
  warmExact(): void { this.lifecycle.warmNamed(); }
  /** Edit accepted rows by exact identity; the continuation, coverage and paged keys stay as accepted. */
  applyExact(revise: (items: readonly T[]) => readonly T[]): boolean {
    if (!this.session) return false;
    return batch(() => this.lifecycle.offerNamedUnit(cut => {
      const items = revise(cut.value.items);
      const before = new Map(cut.value.items.map(row => [String(this.key(row)), row]));
      const edits = new Map<string, ReadCharge | undefined>();
      const changed: [string, number][] = [];
      for (const row of items) {
        const key = String(this.key(row));
        if (before.get(key) !== row) changed.push([key, valueBytes([key, row])]);
        before.delete(key);
      }
      for (const key of before.keys()) edits.set(key, undefined);
      const retire = [...before.keys(), ...changed.map(([key]) => key)]
        .flatMap(key => { const lease = cut.keyed.get(key); return lease instanceof ReadCharge ? [lease] : []; });
      const charges = ReadCharge.replaceDisplayed(this.data.retainedBudget, changed.map(([, bytes]) => bytes), retire);
      changed.forEach(([key], i) => edits.set(key, charges[i]!));
      return { value: items === cut.value.items ? cut.value : { ...cut.value, items: [...items] }, edits };
    }));
  }
  reconcile(): void {
    if (pageContinuationBlock(this.state.peek())) void this.request("hint");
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
    const cursors = new Set(append ? cut!.value.cursors : []);
    let cursor = append ? cut?.cursor : undefined;
    let header = append ? cut?.value.header : undefined;
    let coverage: Coverage | undefined;
    const edits = new Map<string, undefined>();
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
          return { kind: "failed", error: { kind: "invalid_response", message: this.invalidContinuation } };
        }
        // Exact edits may already hold rows past the paged ones; the page takes their place.
        const reached = new Set(page.items.map(this.key));
        let last = items.length - 1;
        while (last >= 0 && !paged.has(this.key(items[last]!))) last--;
        items = [...items.slice(0, last + 1), ...page.items, ...items.slice(last + 1).filter(row => !reached.has(this.key(row)))];
        for (const key of reached) {
          paged.add(key);
          if (cut?.keyed.has(String(key))) edits.set(String(key), undefined);
        }
        coverage = result.value.coverage;
        if (cursor === undefined) break;
      }
      transferred = true;
      return { kind: "accepted", value: { items, header, coverage, cursors, paged, firstPage: !append }, cursor, complete: cursor === undefined,
        depth: (append ? cut!.depth : 0) + depth, leases: [lease], edits, replaceKeyed: !append, replace: append ? "none" : "all" };
    } finally { off(); if (!transferred) lease.close(); }
  }
}

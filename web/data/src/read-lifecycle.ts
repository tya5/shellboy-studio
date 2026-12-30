import { batch } from "@preact/signals-core";
import { lostConnection, type OpError } from "./errors";
import { Cancel } from "./operations";
import { acceptCut, expireCursor, isCompleteEmpty, type Cut } from "./read-cut";
import { canStart, stepMode, type Mode } from "./read-mode";
import { cancel as retireRequest, settles, start as startRequest, supersede, type Receipt } from "./read-request";
import { editLeases, transfer, type DisplayLease, type Replacement } from "./read-display";
import type { PageTransport } from "./store";

export type ReadIntent = "hint" | "reconcile" | "restart" | "more" | "extend";
export interface NamedDisplayLease<C> extends DisplayLease { resize(value: C): void }
export interface Accepted<C> extends Cut<C> {
  readonly token: object;
  /**
   * Kept over an owner change and not confirmed by the current owner (Studio issue 590): its rows may be shown,
   * but nothing may act on them or join from its header. `keep` sets it; a first page makes a cut without it;
   * edits carry it on. More and extend never start on it (Studio #668).
   */
  readonly unconfirmed?: true;
  readonly reconfirmOnReturn?: true;
  readonly leases: readonly DisplayLease[];
  readonly namedDisplay?: NamedDisplayLease<C>;
  readonly keyed: ReadonlyMap<string, DisplayLease>;
}
export type ReadResult<C> =
  | { kind: "accepted"; value: C; depth: number; complete: boolean; cursor?: string; leases: readonly DisplayLease[]; namedDisplay?: NamedDisplayLease<C>; replace: Replacement; edits?: ReadonlyMap<string, DisplayLease | undefined>; commit?(): void; afterPublish?(): void; afterNotify?(): void; discard?(): void }
  | { kind: "failed"; error: OpError }
  | { kind: "replan" }
  | { kind: "cancelled" };
export type IndexCommand = "more" | "retry" | "refresh";

export interface Request<C> {
  readonly intent: ReadIntent;
  readonly execute: (cancel: Cancel, cut: Accepted<C> | undefined, replanning: boolean) => Promise<ReadResult<C>>;
  readonly action?: IndexCommand;
  readonly continuation?: boolean;
  readonly requiresAccepted?: boolean;
  readonly admits?: (state: Lifecycle<C>) => boolean;
  readonly done?: (result?: C) => void;
}
type Demand<C> = Receipt<{ request: Request<C>; cancel: Cancel; cut?: Accepted<C>; replanning: boolean }>;
export interface Lifecycle<C, S = unknown> {
  readonly scope?: S;
  readonly mode: Mode;
  readonly cut?: Accepted<C>;
  readonly current?: Demand<C>;
  readonly queued?: Request<C>;
  readonly hint?: Request<C>;
  readonly failure?: { readonly kind: "section" | "continuation"; readonly error: OpError };
  readonly invalidated?: boolean;
  /**
   * The first read is still wanted though none is in flight: the loader itself answered `cancelled` before any cut
   * (Studio #668). It keeps the first Reading and is answered by the next ready, return, hint or Retry; nothing starts it
   * by itself. With a cut there is nothing to keep: the cut stays as it was.
   */
  readonly wanted?: true;
}
type CutEdit<C> = { revise: (value: C) => C; edits?: ReadonlyMap<string, DisplayLease | undefined>; incomplete?: boolean };
type ImageEdit<C> = { value: C; edits?: ReadonlyMap<string, DisplayLease | undefined> };
type ImageOffer<C> = { type: "offer-summary-image"; prepare: (value: C) => ImageEdit<C> | undefined };
type DemandOptions<S> = {
  replace?: boolean; newScope?: boolean; keep?: boolean; available?: boolean; warm?: boolean;
  scope?: { value: S; matches: (bound: S | undefined) => boolean };
};
export type ReadEvent<C> = Event<C>;
type Event<C, S = unknown> =
  | ({ type: "demand"; request: Request<C> } & DemandOptions<S>)
  | { type: "reply"; demand: Demand<C>; result: ReadResult<C> }
  /** `drop`: what the cut describes has ended, so nothing of it stays to be shown (Studio issue 674). */
  | { type: "cancel"; unavailable?: boolean; unconfirm?: boolean; reconfirmOnReturn?: boolean; drop?: boolean }
  /**
   * `returned`: a new read generation of the same instance without a seen disconnect, which retires an open read and asks
   * it again once (after a seen disconnect, a ready from lost asks as before). By default an idle return asks nothing.
   * `restartOnReturn` asks even when idle.
   * `replaced`: a new instance
   * of the same data directory, whose cut `keep` keeps, unconfirmed (Studio issue 590); `moved`: another data directory,
   * whose cut goes before anything is asked (Studio #668). A ready with none of them while ready changes nothing.
   */
  | { type: "ready"; request?: Request<C>; returned?: boolean; restartOnReturn?: boolean; replaced?: boolean; moved?: boolean; keep?: boolean }
  | { type: "cool"; request?: Request<C> }
  | { type: "read-retained"; token: object; request: Request<C> }
  | { type: "warm"; request?: Request<C> }
  | { type: "retire"; denied?: boolean }
  | { type: "evicted"; token: object }
  | ({ type: "revise" } & CutEdit<C>)
  | { type: "named-unit"; revise: (cut: C) => C }
  | ({ type: "summary-image" } & ImageEdit<C>)
  | { type: "qualification-failed"; error: OpError };
type Effect<C> =
  | { type: "start"; demand: Demand<C> }
  | { type: "finish"; request: Request<C>; value?: C }
  | { type: "cancel"; demand: Demand<C> }
  | { type: "close" | "warm"; leases: readonly DisplayLease[] }
  | { type: "cool"; cut: Accepted<C>; request?: Request<C> }
  | { type: "commit" | "discard"; result: Extract<ReadResult<C>, { kind: "accepted" }> };

const continuing = <C>(request: Request<C>) => request.intent === "more" || request.intent === "extend";
/**
 * More (a page run) and extend (the index) continue from the cut, and only a cut the current owner confirmed gives that
 * authority; asked while a confirming read runs, they wait for it. The one answer for the request and for its control
 * (Studio #668): `start`, `demand`, `pageContinuationBlock` and `indexAction` read it.
 */
export function continuationRefused<C>(state: Pick<Lifecycle<C>, "cut" | "current">): boolean {
  return !!state.cut?.unconfirmed && !state.current;
}

/**
 * The one mapping from the store's qualified owner lifecycle (`observePageTransport`) to a reader's lifecycle event
 * (Studio #668). `PageRun` uses it, and so can a composite reader on its own `ReadLifecycle`. `request` is the reader's
 * read for the event; `keep` keeps a cut over a new instance; `unconfirmOnLoss` marks the cut unconfirmed during a loss
 * for readers that require fresh qualification. `reconfirmOnReturn` allows same-instance identity to restore
 * qualification; readers with per-read authorization must wait for a new accepted cut.
 */
export function followTransport<C>(event: PageTransport, request: Request<C> | undefined, reader: { keep: boolean; unconfirmOnLoss?: boolean; reconfirmOnReturn?: boolean; restartOnReturn?: boolean }): ReadEvent<C> {
  switch (event) {
    case "unavailable": return { type: "cancel", unavailable: true, unconfirm: reader.unconfirmOnLoss, reconfirmOnReturn: reader.reconfirmOnReturn };
    case "available": return { type: "ready", request };
    case "returned": return { type: "ready", returned: true, restartOnReturn: reader.restartOnReturn, request };
    case "owner-replaced": return { type: "ready", replaced: true, keep: reader.keep, request };
    case "owner-moved": return { type: "ready", moved: true, request };
  }
}

function blocksContinuation<C>(state: Lifecycle<C>, request: Request<C>): boolean {
  return continuing(request) && state.cut?.cursor === undefined
    || (continuing(request) || request.continuation === true) && continuationRefused(state);
}

function imageCut<C>(state: Lifecycle<C>): Accepted<C> | undefined {
  return canStart(state.mode) && !state.current && !state.invalidated && !state.failure ? state.cut : undefined;
}

export function initialLifecycle<C, S = unknown>(): Lifecycle<C, S> {
  return { mode: { attachment: "retired", readiness: "ready" } };
}

/** The sole writer of demand, coverage, availability, and retained-cut lifetimes. */
export function transition<C, S = unknown>(state: Lifecycle<C, S>, event: Event<C, S>): { next: Lifecycle<C, S>; effects: Effect<C>[]; publish: boolean; edited: boolean } {
  let next = state, publish = false, edited = false;
  const effects: Effect<C>[] = [];
  const update = (patch: Partial<Lifecycle<C, S>>, visible = true) => { next = { ...next, ...patch }; publish ||= visible; };
  const finish = (request: Request<C> | undefined, value?: C) => { if (request?.done) effects.push({ type: "finish", request, value }); };
  const detach = () => {
    const { retired } = retireRequest(next.current);
    if (retired) { effects.push({ type: "cancel", demand: retired }); finish(retired.work.request); }
    finish(next.queued); finish(next.hint);
    update({ current: undefined, queued: undefined, hint: undefined }, !!(next.current || next.queued));
  };
  const cutLeases = (cut: Accepted<C>) => [...cut.leases, ...cut.keyed.values()];
  const drop = () => {
    if (next.cut) effects.push({ type: "close", leases: cutLeases(next.cut) });
    update({ cut: undefined, failure: undefined, invalidated: undefined, wanted: undefined }, !!(next.cut || next.failure || next.wanted));
  };
  // The rows stay on screen until the new owner's first page replaces them (Studio issue 590).
  const keep = (cut: Accepted<C>, reconfirmOnReturn?: true) => update({ cut: { ...cut, unconfirmed: true, reconfirmOnReturn } });
  const start = (request: Request<C>, replanning = false, retained = false) => {
    if (!(canStart(next.mode) || retained && next.mode.readiness === "ready") || blocksContinuation(next, request)) { finish(request); return; }
    const demand = startRequest({ request, cancel: new Cancel(), cut: next.cut, replanning });
    update({ current: demand, ...(!continuing(request) && { wanted: undefined }) });
    effects.push({ type: "start", demand });
  };
  switch (event.type) {
    case "demand": {
      if (event.request.admits && !event.request.admits(next)) { finish(event.request); break; }
      const scope = event.scope;
      if (event.newScope || scope && (next.mode.attachment === "retired" || !scope.matches(next.scope))) {
        detach();
        if (event.keep && next.cut) keep(next.cut); else drop();
        update({ scope: scope?.value, mode: stepMode(next.mode, event.available === false ? "bind-offline" : "bind") });
      }
      if (event.available && next.mode.readiness !== "ready") update({ mode: stepMode(next.mode, "ready") });
      if (event.warm && next.mode.attachment === "cooled") {
        update({ mode: stepMode(next.mode, "warm") });
        if (next.cut) effects.push({ type: "warm", leases: cutLeases(next.cut) });
      }
      // More waits for a read in flight that may confirm its cut, and is checked again when it would start.
      if (!canStart(next.mode) || blocksContinuation(next, event.request)) { finish(event.request); break; }
      if (next.current?.work.request.action && event.request.intent === "hint") {
        finish(next.hint);
        update({ hint: event.request }, false);
      } else if (event.replace && next.current) {
        const { retired, current } = supersede(next.current, { request: event.request, cancel: new Cancel(), cut: next.cut, replanning: false });
        effects.push({ type: "cancel", demand: retired! });
        // A person's queued action survives the superseded read and plans from the cut the replacement settles (#532).
        const kept = next.queued?.action ? next.queued : undefined;
        finish(retired!.work.request); if (!kept) finish(next.queued); finish(next.hint);
        update({ current, queued: kept, hint: undefined });
        effects.push({ type: "start", demand: current });
      } else if (!next.current) start(event.request);
      else if (event.request.intent === "hint") { finish(next.hint); update({ hint: event.request }, false); }
      else if (next.current.work.request.intent === "hint" && !next.queued) update({ queued: event.request });
      // Only a duplicate click reaches here: `admits` shows one action at a time and a hint never queues, so this repeats the queued action (#532).
      else finish(event.request);
      break;
    }
    case "reply": {
      const { result, demand } = event;
      if (!settles(next.current, demand)) {
        if (result.kind === "accepted") effects.push({ type: "discard", result });
        break;
      }
      if (result.kind === "replan" && demand.work.request.intent === "extend") {
        start(demand.work.request, true);
        break;
      }
      const { queued, hint } = next;
      update({ current: undefined, queued: undefined });
      if (result.kind === "cancelled") {
        // No answer: the demand stays open for the next ready, return, hint or Retry, and starts nothing (Studio #668).
        finish(demand.work.request); finish(queued); finish(hint);
        update({ hint: undefined, ...(!next.cut && { wanted: true as const }) });
        break;
      }
      if (result.kind === "accepted") {
        const { leases, released } = transfer(next.cut?.leases ?? [], result.leases, result.replace);
        const keyed = editLeases(next.cut?.keyed ?? new Map(), result.edits ?? new Map());
        update({ failure: undefined, invalidated: undefined, cut: { ...acceptCut(result.value, result.depth, result.complete, result.cursor), token: {}, leases, namedDisplay: result.namedDisplay, keyed: keyed.leases } });
        effects.push({ type: "commit", result }, { type: "close", leases: [...released, ...keyed.released] });
        if (next.mode.attachment === "cooled") effects.push({ type: "cool", cut: next.cut! });
      } else if (result.kind === "failed" && (!next.failure || !lostConnection(result.error))) {
        const expired = result.error.kind === "owner" && result.error.code === "cursor_expired";
        update({ failure: { kind: demand.work.request.continuation || continuing(demand.work.request) ? "continuation" : "section", error: result.error }, ...(expired && next.cut && { cut: { ...next.cut, ...expireCursor(next.cut) } }) });
      }
      finish(demand.work.request, result.kind === "accepted" ? result.value : undefined);
      if (queued && (!queued.requiresAccepted || result.kind === "accepted")) start(queued);
      else finish(queued);
      if (!next.current && hint) { update({ hint: undefined }, false); start(hint); }
      break;
    }
    case "cancel":
      detach();
      if (event.drop) drop();
      if (event.unconfirm && next.cut && !next.cut.unconfirmed) keep(next.cut, event.reconfirmOnReturn ? true : undefined);
      if (event.unavailable && next.mode.readiness === "ready") update({ mode: stepMode(next.mode, "lost") });
      break;
    case "ready":
      if (next.mode.attachment === "retired") break;
      if (next.mode.readiness === "ready" && !event.replaced && !event.moved
        && !(event.returned && (event.restartOnReturn || next.current || next.queued || next.hint || next.wanted))) break;
      // The read in flight belongs to a retired generation: its late reply settles nothing, and the read still wanted is
      // asked once (Studio #668). By default, a return with no read open asks nothing: the accepted cut stays as it was.
      detach();
      // Same owner data, new instance: a kept cut stays on screen, unconfirmed, until the new instance's first
      // page replaces it in one step; every other run empties at once. Another directory's cut always goes.
      if (event.moved) drop();
      else if (event.replaced) { if (event.keep && next.cut) keep(next.cut); else drop(); }
      else if (next.cut?.reconfirmOnReturn) update({ cut: { ...next.cut, unconfirmed: undefined, reconfirmOnReturn: undefined } });
      update({ mode: stepMode(next.mode, "ready") });
      if (event.request) start(event.request);
      break;
    case "cool":
      if (next.mode.attachment !== "active") break;
      detach(); update({ mode: stepMode(next.mode, "cool") });
      if (next.cut) effects.push({ type: "cool", cut: next.cut, request: event.request });
      break;
    case "read-retained":
      if (!next.current && next.mode.attachment === "cooled" && next.cut?.token === event.token) start(event.request, false, true);
      break;
    case "warm":
      if (next.mode.attachment !== "cooled") break;
      update({ mode: stepMode(next.mode, "warm") });
      if (next.cut) effects.push({ type: "warm", leases: cutLeases(next.cut) });
      if (event.request) start(event.request);
      break;
    case "retire":
      if (next.mode.attachment === "retired" && (next.mode.readiness === "denied") === !!event.denied) break;
      detach(); drop(); update({ scope: undefined, mode: stepMode(next.mode, event.denied ? "deny" : "retire") });
      break;
    case "evicted":
      if (next.mode.attachment === "cooled" && next.cut?.token === event.token) { detach(); drop(); }
      break;
    case "named-unit": {
      if (!canStart(next.mode) || !next.cut) break;
      const cut = next.cut;
      if (next.current?.work.request.intent === "more") {
        const { retired } = retireRequest(next.current);
        if (retired) { effects.push({ type: "cancel", demand: retired }); finish(retired.work.request); }
        update({ current: undefined });
      }
      update({ cut: { ...cut, value: event.revise(cut.value) } });
      edited = true;
      break;
    }
    case "revise":
    case "summary-image": {
      const cut = event.type === "revise" ? next.mode.attachment === "active" && next.cut : imageCut(next);
      if (cut) {
        const keyed = editLeases(cut.keyed, event.edits ?? new Map());
        const incomplete = event.type === "revise" && event.incomplete;
        const value = event.type === "revise" ? event.revise(cut.value) : event.value;
        update({ invalidated: incomplete || next.invalidated,
          cut: { ...cut, value, complete: !incomplete && cut.complete, keyed: keyed.leases } });
        effects.push({ type: "close", leases: keyed.released });
        edited = true;
      } else if (event.edits) effects.push({ type: "close", leases: [...event.edits.values()].filter((lease): lease is DisplayLease => !!lease) });
      break;
    }
    case "qualification-failed":
      if (next.cut && next.mode.attachment === "active") update({ failure: { kind: "section", error: event.error } });
      break;
  }
  return { next, effects, publish, edited };
}

const indexIdle = {
  none: { busy: false }, more: { action: "more", busy: false }, retry: { action: "retry", busy: false },
  refresh: { action: "refresh", busy: false }, offline: { action: "offline", busy: false },
} as const;
const indexBusy = {
  more: { action: "more", busy: true }, retry: { action: "retry", busy: true },
  refresh: { action: "refresh", busy: true },
} as const;

export function indexAction<C>(state: Lifecycle<C>, readable: boolean, boundaryQualified: boolean, child = false): {
  readonly action?: IndexCommand | "offline"; readonly busy: boolean;
} {
  if (!readable || !canStart(state.mode)) return child && (!state.cut || state.failure || state.invalidated || state.cut.cursor !== undefined)
    ? indexIdle.offline : indexIdle.none;
  // Only the person's own action is busy. A hint read keeps the action of the last accepted cut:
  // its continuation waits behind the read and plans from the cut that read accepts (#532).
  const acting = state.current?.work.request.action;
  if (acting && (!child || state.current?.work.request.continuation || state.current?.work.request.intent === "more")) return indexBusy[acting];
  if (child ? state.failure?.kind === "continuation" && !lostConnection(state.failure.error) : state.failure)
    return child && continuationRefused(state) ? indexIdle.offline : indexIdle.retry;
  if (state.cut?.cursor === undefined) return indexIdle.none;
  if (continuationRefused(state)) return child ? indexIdle.offline : indexIdle.none;
  return (boundaryQualified || !!state.current || (child && state.failure?.kind === "section")) && !state.invalidated ? indexIdle.more : child ? indexIdle.none : indexIdle.refresh;
}

export function readActivity<C>(state: Lifecycle<C>, empty: (value: C) => boolean) {
  const intent = state.queued?.intent ?? state.current?.work.request.intent;
  return { loading: !!state.current || !!state.wanted, loadingMore: intent === "more" || intent === "extend", refreshing: intent === "restart" || intent === "reconcile",
    // An admitted refresh does not change the accepted display cut.
    emptyAllowed: canStart(state.mode) && !state.failure && !state.invalidated && isCompleteEmpty(state.cut, empty) };
}

export class ReadLifecycle<C, S = unknown> {
  state = initialLifecycle<C, S>();
  private processing = false;
  private readonly events: (Event<C, S> | ImageOffer<C>)[] = [];
  constructor(private readonly publish: (state: Lifecycle<C, S>, accepted?: C) => void) {}

  /** An accepted cut that a committed row may edit now: no read in flight, none invalidated or failed. */
  get imageReady(): boolean {
    return !this.processing && imageCut(this.state) !== undefined;
  }

  summaryImage(prepare: ImageOffer<C>["prepare"]): boolean {
    return !this.processing && this.enqueue({ type: "offer-summary-image", prepare }) === true;
  }

  reviseNamed(revise: (cut: C) => C): boolean {
    return this.enqueue({ type: "named-unit", revise }) === true;
  }

  dispatch(event: Event<C, S>): void { this.enqueue(event); }

  private enqueue(event: Event<C, S> | ImageOffer<C>): boolean | undefined {
    this.events.push(event);
    if (this.processing) return;
    this.processing = true;
    let outcome: boolean | undefined;
    try {
      while (this.events.length) {
        const offered = this.events.shift()!;
        let event: Event<C, S>;
        if (offered.type === "offer-summary-image") {
          // Materialize reservations while dispatch holds the queue, never in the reducer.
          const cut = imageCut(this.state);
          const edit = cut && offered.prepare(cut.value);
          if (!edit) { outcome ??= false; continue; }
          event = { type: "summary-image", ...edit };
        } else event = offered;
        const { next, effects, publish, edited } = transition(this.state, event);
        outcome ??= edited;
        const accepted = effects.find(effect => effect.type === "commit");
        this.state = next;
        batch(() => {
          if (accepted?.type === "commit") accepted.result.commit?.();
          if (publish) this.publish(next, accepted?.type === "commit" ? accepted.result.value : undefined);
          if (accepted?.type === "commit") accepted.result.afterPublish?.();
          for (const effect of effects) this.run(effect);
        });
        if (accepted?.type === "commit") accepted.result.afterNotify?.();
      }
    } finally { this.processing = false; }
    return outcome;
  }

  request(intent: ReadIntent, execute: Request<C>["execute"], options?: DemandOptions<S> & Pick<Request<C>, "action" | "continuation" | "requiresAccepted" | "admits">): Promise<C | undefined> {
    return new Promise(done => this.dispatch({ type: "demand", request: { intent, execute, done, action: options?.action, continuation: options?.continuation, requiresAccepted: options?.requiresAccepted, admits: options?.admits }, ...options }));
  }

  private run(effect: Effect<C>): void {
    switch (effect.type) {
      case "start": {
        const { demand } = effect;
        void demand.work.request.execute(demand.work.cancel, demand.work.cut, demand.work.replanning).then(result => this.dispatch({ type: "reply", demand, result }), err => {
          this.dispatch({ type: "reply", demand, result: { kind: "failed", error: { kind: "invalid_response", diagnosticText: String(err) } } });
        });
        break;
      }
      case "cancel": effect.demand.work.cancel.cancel(); break;
      case "finish": effect.request.done?.(effect.value); break;
      case "close": for (const lease of effect.leases) lease.close(); break;
      case "warm": for (const lease of effect.leases) lease.warm(); break;
      case "cool": {
        const { cut, request } = effect;
        for (const lease of [...cut.leases, ...cut.keyed.values()]) lease.cool(() => this.dispatch({ type: "evicted", token: cut.token }));
        if (request) this.dispatch({ type: "read-retained", token: cut.token, request });
        break;
      }
      case "discard": effect.result.discard?.(); for (const lease of [...effect.result.leases, ...effect.result.edits?.values() ?? []]) lease?.close(); break;
      case "commit": break;
    }
  }
}

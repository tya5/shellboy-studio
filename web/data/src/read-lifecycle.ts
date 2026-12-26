import { batch } from "@preact/signals-core";
import type { OpError } from "./errors";
import { Cancel } from "./operations";
import { acceptCut, expireCursor, isCompleteEmpty, type Cut } from "./read-cut";
import { canStart, stepMode, type Mode } from "./read-mode";
import { cancel as retireRequest, settles, start as startRequest, supersede, type Receipt } from "./read-request";
import { editLeases, transfer, type DisplayLease, type Replacement } from "./read-display";

export type ReadIntent = "hint" | "reconcile" | "restart" | "more" | "extend";
export interface NamedDisplayLease<C> extends DisplayLease { resize(value: C): void }
export interface Accepted<C> extends Cut<C> {
  readonly token: object;
  /**
   * Kept over an owner change and not confirmed by the current owner (Studio issue 590): its rows may be shown,
   * but nothing may act on them or join from its header. `keep` sets it; a first page makes a cut without it;
   * More and edits carry it on.
   */
  readonly unconfirmed?: true;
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
  readonly requiresAccepted?: boolean;
  readonly admits?: (state: Lifecycle<C>) => boolean;
  readonly done?: (result?: C) => void;
}
type Demand<C> = Receipt<{ request: Request<C>; cancel: Cancel; cut?: Accepted<C>; replanning: boolean }>;
export interface Lifecycle<C> {
  readonly mode: Mode;
  readonly cut?: Accepted<C>;
  readonly current?: Demand<C>;
  readonly queued?: Request<C>;
  readonly hint?: Request<C>;
  readonly error?: OpError;
  readonly invalidated?: boolean;
}
type CutEdit<C> = { revise: (value: C) => C; edits?: ReadonlyMap<string, DisplayLease | undefined>; incomplete?: boolean };
type ImageEdit<C> = { value: C; edits?: ReadonlyMap<string, DisplayLease | undefined> };
type ImageOffer<C> = { type: "offer-summary-image"; prepare: (value: C) => ImageEdit<C> | undefined };
type Event<C> =
  | { type: "demand"; request: Request<C>; replace?: boolean; newScope?: boolean; keep?: boolean; available?: boolean; warm?: boolean }
  | { type: "reply"; demand: Demand<C>; result: ReadResult<C> }
  | { type: "cancel"; unavailable?: boolean; unconfirm?: boolean }
  /** `keep`: an owner-wide display run keeps its cut, unconfirmed, over a replaced instance (Studio issue 590). */
  | { type: "ready"; request?: Request<C>; replaced?: boolean; keep?: boolean }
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

function imageCut<C>(state: Lifecycle<C>): Accepted<C> | undefined {
  return canStart(state.mode) && !state.current && !state.invalidated && !state.error ? state.cut : undefined;
}

export function initialLifecycle<C>(): Lifecycle<C> {
  return { mode: { attachment: "retired", readiness: "ready" } };
}

/** The sole writer of demand, coverage, availability, and retained-cut lifetimes. */
export function transition<C>(state: Lifecycle<C>, event: Event<C>): { next: Lifecycle<C>; effects: Effect<C>[]; publish: boolean; edited: boolean } {
  let next = state, publish = false, edited = false;
  const effects: Effect<C>[] = [];
  const update = (patch: Partial<Lifecycle<C>>, visible = true) => { next = { ...next, ...patch }; publish ||= visible; };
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
    update({ cut: undefined, error: undefined, invalidated: undefined }, !!(next.cut || next.error));
  };
  // The rows stay on screen until the new owner's first page replaces them (Studio issue 590).
  const keep = (cut: Accepted<C>) => update({ cut: { ...cut, unconfirmed: true } });
  const start = (request: Request<C>, replanning = false, retained = false) => {
    if (!(canStart(next.mode) || retained && next.mode.readiness === "ready") || (request.intent === "more" && next.cut?.cursor === undefined)) { finish(request); return; }
    const demand = startRequest({ request, cancel: new Cancel(), cut: next.cut, replanning });
    update({ current: demand });
    effects.push({ type: "start", demand });
  };
  switch (event.type) {
    case "demand": {
      if (event.request.admits && !event.request.admits(next)) { finish(event.request); break; }
      if (event.newScope) { detach(); if (event.keep && next.cut) keep(next.cut); else drop(); update({ mode: stepMode(next.mode, event.available === false ? "bind-offline" : "bind") }); }
      if (event.available && next.mode.readiness !== "ready") update({ mode: stepMode(next.mode, "ready") });
      if (event.warm && next.mode.attachment === "cooled") {
        update({ mode: stepMode(next.mode, "warm") });
        if (next.cut) effects.push({ type: "warm", leases: cutLeases(next.cut) });
      }
      if (!canStart(next.mode) || (event.request.intent === "more" && next.cut?.cursor === undefined)) { finish(event.request); break; }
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
      if (result.kind === "accepted") {
        const { leases, released } = transfer(next.cut?.leases ?? [], result.leases, result.replace);
        const keyed = editLeases(next.cut?.keyed ?? new Map(), result.edits ?? new Map());
        const { intent } = demand.work.request;
        const unconfirmed = intent === "more" || intent === "extend" ? next.cut?.unconfirmed : undefined;
        update({ error: undefined, invalidated: undefined, cut: { ...acceptCut(result.value, result.depth, result.complete, result.cursor), token: {}, leases, namedDisplay: result.namedDisplay, keyed: keyed.leases, ...(unconfirmed && { unconfirmed }) } });
        effects.push({ type: "commit", result }, { type: "close", leases: [...released, ...keyed.released] });
        if (next.mode.attachment === "cooled") effects.push({ type: "cool", cut: next.cut! });
      } else if (result.kind === "failed") {
        const expired = result.error.kind === "owner" && result.error.code === "cursor_expired";
        update({ error: result.error, ...(expired && next.cut && { cut: { ...next.cut, ...expireCursor(next.cut) } }) });
      }
      finish(demand.work.request, result.kind === "accepted" ? result.value : undefined);
      if (queued && (!queued.requiresAccepted || result.kind === "accepted")) start(queued);
      else finish(queued);
      if (!next.current && hint) { update({ hint: undefined }, false); start(hint); }
      break;
    }
    case "cancel":
      detach();
      if (event.unconfirm && next.cut && !next.cut.unconfirmed) keep(next.cut);
      if (event.unavailable && next.mode.readiness === "ready") update({ mode: stepMode(next.mode, "lost") });
      break;
    case "ready":
      if (next.mode.attachment === "retired") break;
      if (next.mode.readiness === "ready" && !event.replaced) break;
      detach();
      // Same owner data, new instance: a kept cut stays on screen, unconfirmed, until the new instance's first
      // page replaces it in one step; every other run empties at once.
      if (event.replaced) { if (event.keep && next.cut) keep(next.cut); else drop(); }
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
      detach(); drop(); update({ mode: stepMode(next.mode, event.denied ? "deny" : "retire") });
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
      if (next.cut && next.mode.attachment === "active") update({ error: event.error });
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
  if (!readable || !canStart(state.mode)) return child && (!state.cut || state.error || state.invalidated || state.cut.cursor !== undefined)
    ? indexIdle.offline : indexIdle.none;
  // Only the person's own action is busy. A hint read keeps the action of the last accepted cut:
  // its continuation waits behind the read and plans from the cut that read accepts (#532).
  const acting = state.current?.work.request.action;
  if (acting) return indexBusy[acting];
  if (state.error) return indexIdle.retry;
  if (state.cut?.cursor === undefined) return indexIdle.none;
  return (boundaryQualified || !!state.current) && !state.invalidated ? indexIdle.more : child ? indexIdle.none : indexIdle.refresh;
}

export function readActivity<C>(state: Lifecycle<C>, empty: (value: C) => boolean) {
  const intent = state.queued?.intent ?? state.current?.work.request.intent;
  return { loading: !!state.current, loadingMore: intent === "more" || intent === "extend", refreshing: intent === "restart" || intent === "reconcile",
    // An admitted refresh does not change the accepted display cut.
    emptyAllowed: canStart(state.mode) && !state.error && !state.invalidated && isCompleteEmpty(state.cut, empty) };
}

export class ReadLifecycle<C> {
  state = initialLifecycle<C>();
  private processing = false;
  private readonly events: (Event<C> | ImageOffer<C>)[] = [];
  constructor(private readonly publish: (state: Lifecycle<C>, accepted?: C) => void) {}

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

  dispatch(event: Event<C>): void { this.enqueue(event); }

  private enqueue(event: Event<C> | ImageOffer<C>): boolean | undefined {
    this.events.push(event);
    if (this.processing) return;
    this.processing = true;
    let outcome: boolean | undefined;
    try {
      while (this.events.length) {
        const offered = this.events.shift()!;
        let event: Event<C>;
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

  request(intent: ReadIntent, execute: Request<C>["execute"], options?: { replace?: boolean; newScope?: boolean; keep?: boolean; available?: boolean; warm?: boolean; action?: IndexCommand; requiresAccepted?: boolean; admits?: Request<C>["admits"] }): Promise<C | undefined> {
    return new Promise(done => this.dispatch({ type: "demand", request: { intent, execute, done, action: options?.action, requiresAccepted: options?.requiresAccepted, admits: options?.admits }, ...options }));
  }

  private run(effect: Effect<C>): void {
    switch (effect.type) {
      case "start": {
        const { demand } = effect;
        void demand.work.request.execute(demand.work.cancel, demand.work.cut, demand.work.replanning).then(result => this.dispatch({ type: "reply", demand, result }), err => {
          this.dispatch({ type: "reply", demand, result: { kind: "failed", error: { kind: "invalid_response", message: String(err) } } });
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

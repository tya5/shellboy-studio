import { batch, effect, signal, untracked, type ReadonlySignal } from "@preact/signals-core";
import { type Cancel, type GuideSource, type ShellboyData } from "../../data/src";
import { retainedStringBytes } from "../../data/src/retained-budget";
import { followTransport, initialLifecycle, ReadLifecycle, type ReadResult, type Request } from "../../data/src/read-lifecycle";
import { readFailed } from "./accepted-page";
import type { Route } from "./route";


export function guideDestinationKey(source: GuideSource): string {
  return JSON.stringify([source.name, source.path]);
}

/** Only a qualified publication can authorize the selected writable destination. */
export function writableGuideDestination(rows: readonly GuideSource[] | undefined, key: string): GuideSource | undefined {
  return rows?.find(row => !row.readOnly && guideDestinationKey(row) === key);
}

type Registry = { instance: string; hint: number; rows: readonly GuideSource[] };

/** One owner read for the Guides page and every open path picker. */
export class GuideSources {
  private readonly pickers = signal(0);
  private readonly life = signal(initialLifecycle<Registry>());
  private readonly lifecycle = new ReadLifecycle<Registry>(life => { this.life.value = life; });
  readonly directory = signal(0);
  readonly dispose: () => void;

  constructor(private readonly data: ShellboyData, route: ReadonlySignal<Route>) {
    let active = false;
    let lastHint: number | undefined;
    const unavailable = { type: "cancel", unavailable: true, unconfirm: true } as const;
    const stopTransport = data.observePageTransport(event => batch(() => {
      if (event === "owner-moved") this.directory.value++;
      // A qualified return can arrive without an intervening unavailable frame.
      if (event === "returned") this.lifecycle.dispatch(unavailable);
      const managed = !!this.owner();
      if (managed || event === "owner-moved" || event === "unavailable") {
        this.lifecycle.dispatch(followTransport(event, active && managed ? this.request("reconcile") : undefined,
          { keep: true, unconfirmOnLoss: true }));
      }
      if (!managed && event !== "unavailable") this.lifecycle.dispatch(unavailable);
    }));
    const stopDemand = effect(() => {
      const current = route.value;
      const wanted = this.pickers.value > 0 || current.view === "settings" && current.section === "docs";
      const hint = data.configChanged.value;
      untracked(() => {
        const previous = active, changed = hint !== lastHint;
        active = wanted;
        lastHint = hint;
        if (!wanted) { if (previous) this.lifecycle.dispatch({ type: "cool" }); return; }
        const life = this.lifecycle.state;
        if (life.mode.attachment === "retired") {
          this.lifecycle.dispatch({ type: "demand", request: this.request("reconcile"), newScope: true, available: !!this.owner() });
        } else if (!previous) {
          const request = this.pickerRows(this.owner()) ? undefined : this.request("reconcile");
          this.lifecycle.dispatch({ type: "warm", request });
        } else if (changed) {
          this.lifecycle.dispatch({ type: "demand", request: this.request("hint") });
        }
      });
    });
    this.dispose = () => { stopDemand(); stopTransport(); this.lifecycle.dispatch({ type: "retire" }); };
  }

  get value() {
    const life = this.life.value;
    return { rows: life.cut?.value.rows, error: life.failure?.error, loading: !!life.current };
  }

  proof() {
    const { cut, failure, mode } = this.life.value;
    const instance = this.owner();
    return instance && cut && cut.value.instance === instance
      && !cut.unconfirmed && !failure && mode.readiness === "ready" ? cut.value : undefined;
  }

  pickerRows(instance: string | undefined): readonly GuideSource[] | undefined {
    const proof = this.proof();
    return proof && proof.instance === instance && proof.hint === this.data.configChanged.value ? proof.rows : undefined;
  }

  owner() {
    const owner = this.data.owner.value;
    return this.data.connection.value === "open" && this.data.coreManagement.value && owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined;
  }

  /** Mutation receipts belong to the connection on which they were admitted, not the retained list. */
  writeConnection() { return this.owner() ? this.data.ownerConnection.value : undefined; }

  retry() {
    if (!this.owner()) return;
    this.lifecycle.dispatch({ type: "demand", request: { ...this.request("restart"), action: "retry" } });
  }

  watchPicker() {
    this.pickers.value++;
    return () => { this.pickers.value--; };
  }

  private request(intent: "reconcile" | "hint" | "restart"): Request<Registry> {
    return { intent, execute: cancel => this.load(cancel) };
  }

  private async load(cancel: Cancel): Promise<ReadResult<Registry>> {
    const instance = this.owner(), hint = this.data.configChanged.peek();
    if (!instance) return { kind: "cancelled" };
    const result = await this.data.operations.guideSources({ cancel, selectedInstance: instance });
    if (cancel.cancelled) return { kind: "cancelled" };
    if (!result.ok) return readFailed(result.error) ? { kind: "failed", error: result.error } : { kind: "cancelled" };
    const rows = result.value;
    const bytes = rows.reduce((size, row) => size + 64 + retainedStringBytes(row.name) + retainedStringBytes(row.path), 32);
    let evicted: (() => void) | undefined;
    const hold = this.data.retainedBudget.reserve(bytes, () => evicted?.());
    if (!hold) return { kind: "failed", error: { kind: "invalid_response", diagnosticText: "Guide source list exceeds retained capacity" } };
    let unpin: (() => void) | undefined = hold.pin();
    const lease = { close: () => { unpin?.(); hold.release(); },
      cool: (gone: () => void) => { evicted = gone; unpin?.(); unpin = undefined; },
      warm: () => { evicted = undefined; unpin ??= hold.pin(); } };
    return { kind: "accepted", value: { instance, hint, rows }, depth: 1, complete: true, leases: [lease], replace: "all",
      discard: () => lease.close() };
  }
}

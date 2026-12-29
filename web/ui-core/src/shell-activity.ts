import { batch, computed, effect, signal, untracked, type ReadonlySignal } from "@preact/signals-core";
import { Cancel, type OpError, type Outcome, type ShellboyData, type ShellEntry, type StderrRange, type ThreadHandle } from "../../data/src";
import type { HistoryItem, ShellOutput } from "../../data/src/protocol";
import { type RetainedMap, retainedStringBytes } from "../../data/src/retained-budget";
import { statusOfShell } from "./status";
import type { ConnectionView } from "./model";
import type { WorkRegions } from "./work";

type ShellScope = { handle: object; epoch: number };
type ShellReadScope = ShellScope & { handle: ThreadHandle };
type ShellPlacement = Pick<ShellEntry, "execution_id" | "thread_id" | "state" | "exit_code" | "foreground">;
type ShellFact = { listed: ShellEntry; exact?: undefined }
  | { listed?: ShellEntry; exact: { accepted: number; fields: ShellPlacement } };
const sameShellScope = (a: ShellReadScope | undefined, b: ShellReadScope) => a?.handle === b.handle && a.epoch === b.epoch;
export interface OutputState {
  text: string;
  stderr?: readonly StderrRange[];
  loading: boolean;
  /** More output exists than this view reads. */
  expired?: boolean;
  error: string | OpError | undefined;
}

export type RetainedShellOutputs = RetainedMap<string, { state: OutputState; completeAt?: number }>;
export const shellOutputKey = (threadId: string, id: string) => `${JSON.stringify(threadId)}:${id}`;

/** `shell.list` page for one Thread; steps beyond it fall back to the state in history. */
const SHELL_LIST_LIMIT = 200;
type ShellFacts = { rows: ReadonlyMap<string, ShellFact>; stamp?: ShellScope; exactRevision: number };
export const initialShellFacts = (): ShellFacts => ({ rows: new Map(), exactRevision: 0 });

const scopeMatches = (issued: ShellScope, handle: object | undefined, epoch: number | undefined) =>
  issued.handle === handle && issued.epoch === epoch;
const scopedRows = (facts: ShellFacts, stamp: ShellScope) =>
  facts.stamp && scopeMatches(facts.stamp, stamp.handle, stamp.epoch) ? facts.rows : new Map<string, ShellFact>();

export function retainShellPlacement(facts: ShellFacts, stamp: ShellScope, demand: ReadonlySet<string>): ShellFacts {
  if (!facts.stamp || !scopeMatches(facts.stamp, stamp.handle, stamp.epoch)) return facts;
  let rows: Map<string, ShellFact> | undefined;
  for (const [id, fact] of facts.rows) {
    if (!fact.exact || demand.has(id)) continue;
    rows ??= new Map(facts.rows);
    if (fact.listed) rows.set(id, { listed: fact.listed });
    else rows.delete(id);
  }
  return rows ? { ...facts, rows } : facts;
}

export function acceptShellList(facts: ShellFacts, stamp: ShellScope, exactAtStart: number, items: readonly ShellEntry[], demand: ReadonlySet<string>): ShellFacts {
  const rows = new Map<string, ShellFact>(items.slice(0, SHELL_LIST_LIMIT).map(listed => [listed.execution_id, { listed }]));
  for (const [id, { exact }] of scopedRows(facts, stamp)) {
    const row = rows.get(id);
    // A list owns membership, but omission cannot negate a demanded exact placement.
    if (exact && demand.has(id) && (!row || exact.accepted > exactAtStart || typeof row.listed?.foreground !== "boolean")) rows.set(id, { listed: row?.listed, exact });
  }
  return { ...facts, rows, stamp };
}

export function acceptShellPlacement(facts: ShellFacts, stamp: ShellScope, id: string, fields: ShellPlacement, demand: ReadonlySet<string>): ShellFacts {
  if (!demand.has(id)) return facts;
  const rows = new Map(scopedRows(facts, stamp));
  const accepted = facts.exactRevision + 1;
  rows.set(id, { listed: rows.get(id)?.listed, exact: { accepted, fields } });
  return { rows, stamp, exactRevision: accepted };
}

type OutputScope = { handle: Pick<ThreadHandle, "context"> | undefined; epoch: number | undefined };
type OutputReceipt = OutputScope & { watch: object; execution: string; cursor?: string };
type OutputWalk = { receipt: OutputReceipt; text: string; stderr: StderrRange[] };

export function beginOutput(scope: OutputScope, watch: object, execution: string): OutputWalk {
  return { receipt: { ...scope, watch, execution }, text: "", stderr: [] };
}

const sameOutputScope = (a: OutputScope, b: OutputScope) => a.handle === b.handle && a.epoch === b.epoch;

type OutputDemand = { scope: OutputScope; state: string | undefined; inWork: boolean };
function observeOutput(previous: OutputDemand, next: OutputDemand, tickChanged: boolean, complete: boolean) {
  return { demand: next, read: !sameOutputScope(previous.scope, next.scope) || (!complete &&
    (previous.state !== next.state || previous.inWork !== next.inWork || (tickChanged && statusOfShell(next.state, undefined) === "running"))) };
}

function ownsOutput(walk: OutputWalk | undefined, receipt: OutputReceipt, current: OutputScope, watch: object | undefined) {
  return walk?.receipt === receipt && receipt.watch === watch && sameOutputScope(receipt, current);
}

const outputBytes = (id: string, text: string, stderr: readonly StderrRange[], cursor?: string) =>
  96 + retainedStringBytes(id) + retainedStringBytes(text) + stderr.length * 48 + (cursor === undefined ? 0 : retainedStringBytes(cursor));

export function retainShellOutput(retained: RetainedShellOutputs, key: string, state: OutputState, completeAt?: number): void {
  const { text, stderr, error } = state;
  const bytes = outputBytes(key, text, stderr ?? []) + (error ? retainedStringBytes(typeof error === "string" ? error : JSON.stringify(error)) : 0);
  retained.set(key, { state, completeAt }, bytes);
}

export function settleOutput(walk: OutputWalk | undefined, receipt: OutputReceipt, current: OutputScope,
  watch: object | undefined, out: Outcome<ShellOutput>, previous?: OutputState) {
  if (!walk || !ownsOutput(walk, receipt, current, watch))
    return { kind: "obsolete" } as const;
  const finish = (text: string, stderr: readonly StderrRange[], complete: boolean, error?: string | OpError, expired = false) => ({
    kind: "finished", complete, output: { text, loading: false, error, ...(stderr.length ? { stderr } : {}), ...(expired && { expired }) },
  } as const);
  const refuse = (error: string | OpError, expired = false) => finish(expired ? "" : previous?.text ?? "", expired ? [] : previous?.stderr ?? [], false, error, expired);
  if (!out.ok) return out.error.kind === "cancelled" ? { kind: "obsolete" } as const
    : refuse(out.error, out.error.kind === "owner" && out.error.code === "output_expired");
  const page = out.value;
  if (page.execution_id !== receipt.execution) return refuse("shell.read returned a different execution");
  const complete = page.output_complete === true;
  const cursor = complete ? undefined : page.cursor ?? undefined;
  if (page.text && cursor !== undefined && cursor === receipt.cursor) return refuse("Shell output continuation did not advance");
  const bytes = outputBytes(receipt.execution, walk.text, walk.stderr, cursor) + retainedStringBytes(page.text) + (page.stderr?.length ?? 0) * 48;
  return { kind: "stage", bytes, text: page.text, stderr: page.stderr,
    next: page.text && cursor !== undefined ? { ...receipt, cursor } : undefined, complete } as const;
}

type OutputRead = { scope: OutputScope; cancel: Cancel; changed: boolean; walk?: OutputWalk };

type Ports = {
  data: ShellboyData;
  handle: ReadonlySignal<ThreadHandle | undefined>;
  shown: ReadonlySignal<boolean>;
  connection: () => ReadonlySignal<ConnectionView>;
  accepted: () => readonly HistoryItem[];
  running: () => WorkRegions["running"];
  retained: RetainedShellOutputs;
  holds: () => Iterable<string | null>;
  threadCancel: () => Cancel;
};

export class ShellActivity {
  private readonly shellFacts = signal(initialShellFacts());
  readonly shells = computed<ReadonlyMap<string, ShellEntry>>(() => new Map([...this.shellFacts.value.rows].map(([id, fact]) => [id,
    fact.exact ? { ...fact.listed, ...fact.exact.fields } : fact.listed,
  ])));
  private readonly loadingOutputs = signal<ReadonlyMap<string, OutputState>>(new Map());
  readonly outputs = computed(() => {
    const outputs = new Map(this.loadingOutputs.value);
    const prefix = this.outputKey("");
    for (const key of this.ports.retained.observedKeys()) {
      if (key.startsWith(prefix)) outputs.set(key.slice(prefix.length), this.ports.retained.peek(key)!.state);
    }
    return outputs;
  });
  private readonly watchedOutputs = new Map<string, { count: number; demand: OutputDemand; unpin: () => void }>();
  private shellRead?: { scope: ShellReadScope; close(): void };
  private placementReads?: { handle: ThreadHandle; epoch: number; cancel: Cancel; dirty: Set<string>; attempted: Set<string>; reading: boolean };
  /** A step's output read, cancelled when its row closes. */
  private outputReads = new Map<string, OutputRead>();
  private get data() { return this.ports.data; }
  private get ops() { return this.data.operations; }
  private get handle() { return this.ports.handle; }
  private get shown() { return this.ports.shown; }
  private get connection() { return this.ports.connection(); }
  constructor(private readonly ports: Ports) {}
  private outputKey(id: string) { return shellOutputKey(this.handle.peek()!.threadId, id); }
  private get retainedOutputs() { return this.ports.retained; }

  bind(disposers: (() => void)[]): void {
    // Only accepted shell demand changes renew metadata; History notifications alone do not.
    disposers.push(effect(() => {
      const handle = this.handle.value;
      if (!handle || !this.shown.value || this.connection.value !== "connected") return;
      const epoch = handle.liveEpochSignal.value;
      untracked(() => { this.bindShellPage({ handle, epoch }); });
    }));
    disposers.push(this.data.link.subscribe(event => {
      if (event.kind !== "frame") return;
      const handle = this.handle.peek();
      if (!handle || !this.shown.peek() || this.connection.peek() !== "connected") return;
      const frame = event.frame;
      if (frame.t === "resync") this.dirtyShellPlacements(handle, this.placementDemand.peek());
      else if (frame.t === "shell_output" && frame.thread_id === handle.threadId && this.watchedOutputs.has(frame.execution_id))
        void this.readOutput(frame.execution_id);
      else if (frame.t === "shell_placement" && frame.thread_id === handle.threadId)
        this.dirtyShellPlacements(handle, [frame.execution_id]);
    }));
    let outputTick: number | undefined;
    disposers.push(effect(() => {
      if (!this.shown.value || this.connection.value !== "connected") return;
      const handle = this.handle.value;
      const scope = { handle, epoch: handle?.liveEpochSignal.value };
      const tick = handle?.historyTick.value;
      const changed = tick !== outputTick;
      outputTick = tick;
      const observations = this.shellObservations.value;
      untracked(() => {
        for (const [id, watch] of this.watchedOutputs) {
          const observation = observations.get(id);
          const state = observation?.outputState;
          const inWork = observation?.workState !== undefined;
          const step = observeOutput(watch.demand, { scope, state, inWork }, changed, this.retainedOutputs.peek(this.outputKey(id))?.completeAt !== undefined);
          watch.demand = step.demand;
          if (step.read) void this.readOutput(id, scope);
        }
      });
    }));
  }

  readonly placementCut = computed(() => {
    const handle = this.handle.value;
    const epoch = handle?.liveEpochSignal.value;
    const { stamp } = this.shellFacts.value;
    return stamp && scopeMatches(stamp, handle, epoch) ? this.shells.value : undefined;
  });

  retireScope(): void {
    this.resetFacts();
    const listing = this.shellRead;
    this.shellRead = undefined;
    listing?.close();
    listing?.scope.handle.panelReads.publishPlacement(new Map());
    this.clearPlacementReads();
    const prefix = this.outputKey("");
    for (const key of this.retainedOutputs.keys()) {
      if (key.startsWith(prefix) && this.retainedOutputs.peek(key)?.completeAt === undefined) this.retainedOutputs.delete(key);
    }
  }

  resetFacts(): void { this.shellFacts.value = { ...this.shellFacts.peek(), rows: new Map(), stamp: undefined }; }

  readonly shellObservations = computed(() => {
    const observations = new Map<string, { accepted?: { state?: string }; workState?: string; outputState?: string }>();
    const entry = (id: string) => {
      let observation = observations.get(id);
      if (!observation) { observation = {}; observations.set(id, observation); }
      return observation;
    };
    for (const item of this.ports.accepted()) for (const step of item.executions ?? [])
      entry(step.execution_id).accepted = { state: step.state };
    for (const item of this.handle.value?.work.value.value?.items ?? [])
      if (item.kind === "shell" && item.execution_id) entry(item.execution_id).accepted = { state: item.state };
    for (const row of this.ports.running()) entry(row.id).workState = row.state;
    const metadata = this.placementCut.value;
    if (metadata) for (const id of metadata.keys()) entry(id);
    for (const [id, observation] of observations) {
      const fact = metadata?.get(id);
      const status = statusOfShell(fact?.state, fact?.exit_code);
      // Only recognized terminal metadata can supersede an accepted execution state.
      observation.outputState = status && status !== "running" ? fact?.state : observation.accepted?.state ?? fact?.state;
    }
    return observations;
  });

  private readonly historyShellDemand = computed(() => this.ports.accepted().flatMap(item =>
    (item.executions ?? []).map(step => [step.execution_id, step.state] as const)));

  private bindShellPage(scope: ShellReadScope): void {
    const previous = this.shellRead;
    if (sameShellScope(previous?.scope, scope)) return;
    if (this.placementReads && (this.placementReads.handle !== scope.handle || this.placementReads.epoch !== scope.epoch)) this.clearPlacementReads();
    const { handle, epoch } = scope;
    const reads = handle.panelReads;
    const lease = reads.observeShells(handle.context, this.historyShellDemand);
    previous?.close();
    let accepted: readonly ShellEntry[] | undefined;
    let exactAtStart = this.shellFacts.peek().exactRevision;
    const stop = effect(() => {
      const cut = reads.shells.state.value;
      if (cut.loading) { exactAtStart = this.shellFacts.peek().exactRevision; return; }
      if (!cut.loaded || cut.error || accepted === cut.items || !scopeMatches(scope, this.handle.peek(), handle.liveEpoch())) return;
      accepted = cut.items;
      this.shellFacts.value = acceptShellList(this.shellFacts.peek(), { handle, epoch }, exactAtStart, cut.items, this.placementDemand.peek());
    });
    const qualifyPlacement = effect(() => {
      const demand = this.placementDemand.value;
      const cut = reads.shells.state.value;
      const facts = this.placementCut.value;
      if (handle.liveEpochSignal.value !== epoch || this.handle.value !== handle) return;
      const connected = this.connection.value === "connected";
      untracked(() => {
        const current = this.shellFacts.peek();
        const retained = retainShellPlacement(current, scope, demand);
        if (retained !== current) this.shellFacts.value = retained;
        const attempted = this.placementReads?.attempted;
        if (attempted) for (const id of attempted) if (!demand.has(id)) attempted.delete(id);
        if (!connected || (!cut.loaded && !cut.error) || cut.loading) return;
        // Exact facts are scoped to demand, not charged to the bounded base page.
        const missing = [...demand].filter(id => !attempted?.has(id) && typeof facts?.get(id)?.foreground !== "boolean");
        if (missing.length) this.dirtyShellPlacements(handle, missing);
      });
    });
    const publish = effect(() => {
      const placement = this.placementCut.value;
      if (this.handle.peek() === handle) reads.publishPlacement(placement ?? new Map());
    });
    this.shellRead = { scope, close: () => { publish(); qualifyPlacement(); stop(); lease(); } };
  }

  private clearPlacementReads(): void {
    const reads = this.placementReads;
    this.placementReads = undefined;
    reads?.cancel.cancel();
  }

  private dirtyShellPlacements(handle: ThreadHandle, ids: Iterable<string>): void {
    const epoch = handle.liveEpoch();
    let reads = this.placementReads;
    if (reads?.handle !== handle || reads.epoch !== epoch) {
      this.clearPlacementReads();
      this.placementReads = reads = { handle, epoch, cancel: new Cancel(), dirty: new Set(), attempted: new Set(), reading: false };
    }
    // Keep dirty work scoped to live Work and current delivery holds, not historical executions.
    const demand = this.placementDemand.peek();
    for (const pending of reads.dirty) if (!demand.has(pending)) reads.dirty.delete(pending);
    for (const id of ids) if (demand.has(id)) { reads.attempted.add(id); reads.dirty.add(id); }
    if (reads.dirty.size && !reads.reading) void this.refreshShellPlacements(reads);
  }

  private readonly placementDemand = computed(() => new Set([
    ...this.ports.running().map(row => row.id),
    ...[...this.ports.holds()].filter(id => id !== null),
  ]));

  private async refreshShellPlacements(reads: NonNullable<ShellActivity["placementReads"]>): Promise<void> {
    const { handle, epoch, cancel, dirty } = reads;
    const current = () => this.placementReads === reads && !cancel.cancelled && scopeMatches(reads, this.handle.peek(), handle.liveEpoch()) && this.shown.peek() && this.connection.peek() === "connected";
    reads.reading = true;
    try {
      for (const id of dirty) {
        if (!current()) break;
        dirty.delete(id);
        if (!this.placementDemand.peek().has(id)) continue;
        const out = await this.ops.shellPlacement(handle.context, id, { cancel });
        if (!current()) break;
        if (!out.ok || dirty.has(id)) continue;
        this.shellFacts.value = acceptShellPlacement(this.shellFacts.peek(), { handle, epoch }, id, out.value, this.placementDemand.peek());
      }
    } finally {
      reads.reading = false;
      if (!current()) dirty.clear();
    }
  }

  private writeOutput(id: string, next?: OutputState): void {
    const outputs = new Map(this.loadingOutputs.peek());
    if (next) outputs.set(id, next); else outputs.delete(id);
    this.loadingOutputs.value = outputs;
  }

  releaseOutputWatches(): void {
    for (const id of this.watchedOutputs.keys()) this.releaseOutput(id);
    this.watchedOutputs.clear();
  }

  private releaseOutput(id: string): void {
    const active = this.outputReads.get(id);
    this.outputReads.delete(id);
    if (this.loadingOutputs.peek().has(id)) this.writeOutput(id);
    active?.cancel.cancel();
    this.watchedOutputs.get(id)?.unpin();
  }

  resetOutputWatches(): void {
    for (const [id, watch] of this.watchedOutputs) {
      this.releaseOutput(id);
      watch.demand = { ...watch.demand, state: undefined, inWork: false };
      watch.unpin = this.retainedOutputs.pin(this.outputKey(id));
    }
  }

  isRunning(id: string): boolean { return this.shellObservations.value.get(id)?.workState === "running"; }

  /** A step pins its retained output. Only owner-confirmed complete results skip a read. */
  watchOutput(executionId: string): () => void {
    let watch = this.watchedOutputs.get(executionId);
    if (watch) watch.count++;
    else {
      const key = this.outputKey(executionId);
      this.retainedOutputs.touch(key);
      const observation = this.shellObservations.peek().get(executionId);
      watch = { count: 1, demand: { scope: this.outputScope(), state: observation?.outputState, inWork: observation?.workState !== undefined }, unpin: this.retainedOutputs.pin(key) };
      this.watchedOutputs.set(executionId, watch);
      const retained = this.retainedOutputs.peek(key);
      if (retained?.completeAt === undefined || retained.completeAt !== this.handle.peek()?.historyTick.peek()) void this.readOutput(executionId);
    }
    let released = false;
    return () => {
      if (released || this.watchedOutputs.get(executionId) !== watch) return;
      released = true;
      if (--watch.count > 0) return;
      this.releaseOutput(executionId);
      this.watchedOutputs.delete(executionId);
    };
  }

  private async readOutput(executionId: string, scope = this.outputScope()): Promise<void> {
    const current = this.outputReads.get(executionId);
    if (current && sameOutputScope(current.scope, scope)) { current.changed = true; return; }
    current?.cancel.cancel();
    const cancel = new Cancel();
    const read: OutputRead = { scope, cancel, changed: false };
    this.outputReads.set(executionId, read);
    const forget = this.ports.threadCancel().add(() => cancel.cancel());
    try {
      do {
        read.changed = false;
        await this.readOutputPages(executionId, read);
      } while (read.changed && this.retainedOutputs.peek(this.outputKey(executionId))?.completeAt === undefined && !cancel.cancelled && this.outputReads.get(executionId) === read);
    } finally {
      forget();
      if (this.outputReads.get(executionId) === read) this.outputReads.delete(executionId);
    }
  }

  private outputScope(): OutputScope {
    const handle = this.handle.peek();
    return { handle, epoch: handle?.liveEpoch() };
  }

  private async readOutputPages(id: string, read: OutputRead): Promise<void> {
    const { cancel } = read;
    const watch = this.watchedOutputs.get(id);
    const context = read.scope.handle?.context;
    if (!watch || !context || cancel.cancelled) return;
    const cur = this.outputs.peek().get(id);
    const stamp = this.handle.peek()?.historyTick.peek();
    const key = this.outputKey(id);
    const clearLoading = () => {
      if (this.outputReads.get(id) === read && this.loadingOutputs.peek().has(id)) this.writeOutput(id);
    };
    const { reservation, releaseOnCancel } = batch(() => {
      read.walk = beginOutput(read.scope, watch, id);
      const reservation = this.data.retainedBudget.reserve(outputBytes(id, "", []), () => {}, true)!;
      const releaseOnCancel = cancel.add(() => {
        reservation.release();
        clearLoading();
      });
      if (!cur) this.writeOutput(id, { text: "", loading: true, error: undefined });
      return { reservation, releaseOnCancel };
    });
    try {
      while (!cancel.cancelled && read.walk) {
        const { receipt } = read.walk;
        const out = await this.ops.shellRead(context, { execution_id: receipt.execution, segments: true,
          ...(receipt.cursor !== undefined && { cursor: receipt.cursor }) }, { cancel });
        const more = batch(() => {
          const walk = cancel.cancelled ? undefined : this.outputReads.get(id)?.walk;
          const step = settleOutput(walk, receipt, this.outputScope(), this.watchedOutputs.get(id), out, cur);
          if (step.kind === "obsolete") { reservation.release(); clearLoading(); return false; }
          let next: OutputState;
          if (step.kind === "stage") {
            reservation.resize(step.bytes);
            const staged = walk!;
            const offset = staged.text.length;
            staged.text += step.text;
            for (const { start, end } of step.stderr ?? []) staged.stderr.push({ start: offset + start, end: offset + end });
            if (step.next) { staged.receipt = step.next; return true; }
            next = { text: staged.text, ...(staged.stderr.length ? { stderr: staged.stderr } : {}), loading: false, error: undefined };
          } else next = step.output;
          read.walk = undefined;
          const { text, stderr: ranges, error } = next;
          const completeAt = step.complete ? stamp : undefined;
          reservation.release();
          if (this.loadingOutputs.peek().has(id)) this.writeOutput(id);
          const prior = this.retainedOutputs.peek(key);
          if (prior && prior.state === cur && cur.text === text && cur.error === error && cur.expired === next.expired &&
              cur.stderr?.length === ranges?.length && (!ranges || ranges.every(({ start, end }, i) => cur.stderr?.[i]?.start === start && cur.stderr?.[i]?.end === end))) {
            prior.completeAt = completeAt;
          } else retainShellOutput(this.retainedOutputs, key, next, completeAt);
          return false;
        });
        if (!more) return;
      }
    } finally {
      releaseOnCancel();
      reservation.release();
    }
  }

}

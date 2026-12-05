import { batch, computed, effect, signal, untracked, type ReadonlySignal, type Signal } from "@preact/signals-core";
import { Cancel, type ShellboyData, type ShellEntry, type StderrRange, type ThreadHandle } from "../../data/src";
import type { HistoryItem, ShellOutput } from "../../data/src/protocol";
import { RetainedMap, retainedStringBytes } from "../../data/src/retained-budget";
import { statusOfShell } from "./status";
import type { ConnectionView } from "./model";
import type { Route } from "./route";
import type { WorkRegions } from "./work";

type ShellScope = { handle: object; epoch: number };
type ShellReadScope = ShellScope & { handle: ThreadHandle; executions: string };
type ShellPlacement = Pick<ShellEntry, "execution_id" | "thread_id" | "state" | "exit_code" | "foreground">;
type ShellFact = { listed: ShellEntry; exact?: undefined }
  | { listed?: ShellEntry; exact: { accepted: number; fields: ShellPlacement } };
const sameShellScope = (a: ShellReadScope | undefined, b: ShellReadScope) => a?.handle === b.handle && a.epoch === b.epoch && a.executions === b.executions;
export interface OutputState {
  text: string;
  stderr?: readonly StderrRange[];
  loading: boolean;
  /** More output exists than this view reads. */
  expired?: boolean;
  error: string | undefined;
}

/** `shell.list` page for one Thread; steps beyond it fall back to the state in history. */
const SHELL_LIST_LIMIT = 200;
type ShellFacts = { rows: ReadonlyMap<string, ShellFact>; stamp?: ShellScope; exactRevision: number };
export const initialShellFacts = (): ShellFacts => ({ rows: new Map(), exactRevision: 0 });

export const scopeMatches = (issued: ShellScope, handle: object | undefined, epoch: number | undefined) =>
  issued.handle === handle && issued.epoch === epoch;
const scopedRows = (facts: ShellFacts, stamp: ShellScope) =>
  facts.stamp && scopeMatches(facts.stamp, stamp.handle, stamp.epoch) ? facts.rows : new Map<string, ShellFact>();

function keepShellFacts(facts: ShellFacts, rows: Map<string, ShellFact>, stamp: ShellScope, demand: ReadonlySet<string>): ShellFacts {
  for (const id of rows.keys()) {
    if (rows.size <= SHELL_LIST_LIMIT) break;
    if (!demand.has(id)) rows.delete(id);
  }
  while (rows.size > SHELL_LIST_LIMIT) rows.delete(rows.keys().next().value!);
  return { ...facts, rows, stamp };
}

export function acceptShellList(facts: ShellFacts, stamp: ShellScope, exactAtStart: number, items: readonly ShellEntry[], demand: ReadonlySet<string>): ShellFacts {
  const rows = new Map<string, ShellFact>(items.map(listed => [listed.execution_id, { listed }]));
  for (const [id, { exact }] of scopedRows(facts, stamp)) {
    const row = rows.get(id);
    // A list owns membership, but omission cannot negate a demanded exact placement.
    if (exact && (row ? exact.accepted > exactAtStart : demand.has(id))) rows.set(id, { listed: row?.listed, exact });
  }
  return keepShellFacts(facts, rows, stamp, demand);
}

export function acceptShellPlacement(facts: ShellFacts, stamp: ShellScope, id: string, fields: ShellPlacement, demand: ReadonlySet<string>): ShellFacts {
  const rows = new Map(scopedRows(facts, stamp));
  const accepted = facts.exactRevision + 1;
  rows.set(id, { listed: rows.get(id)?.listed, exact: { accepted, fields } });
  return keepShellFacts({ ...facts, exactRevision: accepted }, rows, stamp, demand);
}

export type OutputWalk = { text: string; stderr: readonly StderrRange[]; cursor?: string; complete: boolean };
export const initialOutputWalk = (): OutputWalk => ({ text: "", stderr: [], complete: false });
export function acceptOutputPage(walk: OutputWalk, id: string, page: ShellOutput) {
  if (page.execution_id !== id) return { kind: "refused", error: "shell.read returned a different execution" } as const;
  const cursor = page.output_complete === true ? undefined : page.cursor ?? undefined;
  if (page.text && cursor !== undefined && cursor === walk.cursor)
    return { kind: "refused", error: "Shell output continuation did not advance" } as const;
  return { kind: "page", cursor, more: !!page.text && cursor !== undefined } as const;
}

export function appendOutputPage(walk: OutputWalk, page: ShellOutput, cursor: string | undefined): OutputWalk {
  return { text: walk.text + page.text, cursor, complete: page.output_complete === true,
    stderr: [...walk.stderr, ...(page.stderr ?? []).map(({ start, end }) => ({ start: walk.text.length + start, end: walk.text.length + end }))] };
}

type Ports = {
  data: ShellboyData;
  handle: ReadonlySignal<ThreadHandle | undefined>;
  route: ReadonlySignal<Route>;
  connection: () => ReadonlySignal<ConnectionView>;
  accepted: () => readonly HistoryItem[];
  running: () => WorkRegions["running"];
  holds: () => ReadonlyMap<string, { executionId?: string }>;
  threadCancel: () => Cancel;
};

export class ShellActivity {
  private readonly shellFacts = signal(initialShellFacts());
  readonly shells = computed<ReadonlyMap<string, ShellEntry>>(() => new Map([...this.shellFacts.value.rows].map(([id, fact]) => [id,
    fact.exact ? { ...fact.listed, ...fact.exact.fields } : fact.listed,
  ])));
  readonly outputs: Signal<ReadonlyMap<string, OutputState>> = signal(new Map());
  private readonly watchedOutputs = new Map<string, { count: number; state: string | undefined; inWork: boolean; unpin: () => void }>();
  private readonly retainedOutputs: RetainedMap<string, { completeAt?: string }>;
  private shellRead?: { scope: ShellReadScope; cancel: Cancel };
  private placementReads?: { handle: ThreadHandle; epoch: number; cancel: Cancel; dirty: Set<string>; reading: boolean };
  /** A step's output read, cancelled when its row closes. */
  private outputReads = new Map<string, { cancel: Cancel; changed: boolean }>();
  private get data() { return this.ports.data; }
  private get ops() { return this.data.operations; }
  private get handle() { return this.ports.handle; }
  private get route() { return this.ports.route; }
  private get connection() { return this.ports.connection(); }
  constructor(private readonly ports: Ports) {
    this.retainedOutputs = new RetainedMap(this.data.retainedBudget, id => this.writeOutput(id), true);
  }

  bind(disposers: (() => void)[]): void {
    // Only accepted shell demand changes renew metadata; History notifications alone do not.
    disposers.push(effect(() => {
      const handle = this.handle.value;
      const executions = this.shellDemand.value;
      if (!handle || this.route.value.view !== "conversation" || this.connection.value !== "connected") return;
      const epoch = handle.liveEpochSignal.value;
      untracked(() => { void this.refreshShells({ handle, epoch, executions }); });
    }));
    disposers.push(this.data.link.subscribe(event => {
      if (event.kind !== "frame") return;
      const handle = this.handle.peek();
      if (!handle || this.route.peek().view !== "conversation" || this.connection.peek() !== "connected") return;
      const frame = event.frame;
      if (frame.t === "resync") this.dirtyShellPlacements(handle, this.placementDemand.peek());
      else if (frame.t === "shell_placement" && frame.thread_id === handle.threadId)
        this.dirtyShellPlacements(handle, [frame.execution_id]);
    }));
    let outputTick: number | undefined;
    disposers.push(effect(() => {
      if (this.route.value.view !== "conversation" || this.connection.value !== "connected") return;
      const tick = this.handle.value?.historyTick.value;
      const changed = tick !== outputTick;
      outputTick = tick;
      const observations = this.shellObservations.value;
      untracked(() => {
        for (const [id, watch] of this.watchedOutputs) {
          const observation = observations.get(id);
          const state = observation?.outputState;
          const inWork = observation?.workState !== undefined;
          const observedChange = state !== watch.state || inWork !== watch.inWork;
          watch.state = state;
          watch.inWork = inWork;
          if (this.retainedOutputs.peek(id)?.completeAt === undefined &&
              (observedChange || (changed && statusOfShell(state, undefined) === "running"))) void this.readOutput(id);
        }
      });
    }));
  }

  get stamp() { return this.shellFacts.value.stamp; }

  retireScope(): void {
    this.shellFacts.value = { ...this.shellFacts.peek(), stamp: undefined };
    const listing = this.shellRead;
    this.shellRead = undefined;
    listing?.cancel.cancel();
    this.clearPlacementReads();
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
    const metadata = this.shells.value;
    for (const id of metadata.keys()) entry(id);
    for (const [id, observation] of observations) {
      const fact = metadata.get(id);
      const status = statusOfShell(fact?.state, fact?.exit_code);
      // Only recognized terminal metadata can supersede an accepted execution state.
      observation.outputState = status && status !== "running" ? fact?.state : observation.accepted?.state ?? fact?.state;
    }
    return observations;
  });

  private readonly shellDemand = computed(() => {
    const executions = [...this.shellObservations.value].flatMap(([id, observation]) =>
      observation.accepted ? [[id, observation.accepted.state] as const] : []);
    return executions.length ? JSON.stringify(executions.sort(([a], [b]) => a.localeCompare(b))) : "";
  });

  private async refreshShells(scope: ShellReadScope): Promise<void> {
    const previous = this.shellRead;
    if (sameShellScope(previous?.scope, scope)) return;
    previous?.cancel.cancel();
    if (!scope.executions) { this.shellRead = undefined; return; }
    if (this.placementReads && (this.placementReads.handle !== scope.handle || this.placementReads.epoch !== scope.epoch)) this.clearPlacementReads();
    const attempt = { scope, cancel: new Cancel() };
    const exactAtStart = this.shellFacts.peek().exactRevision;
    this.shellRead = attempt;
    const { handle, epoch } = scope;
    const out = await this.ops.shellList({ thread_id: handle.threadId, limit: SHELL_LIST_LIMIT }, { cancel: attempt.cancel });
    if (!out.ok || this.shellRead !== attempt || attempt.cancel.cancelled ||
        !scopeMatches(scope, this.handle.peek(), handle.liveEpoch()) || this.connection.peek() !== "connected") return;
    this.shellFacts.value = acceptShellList(this.shellFacts.peek(), scope, exactAtStart, out.value.items, this.placementDemand.peek());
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
      this.placementReads = reads = { handle, epoch, cancel: new Cancel(), dirty: new Set(), reading: false };
    }
    // Keep dirty work scoped to live Work and current delivery holds, not historical executions.
    const demand = this.placementDemand.peek();
    for (const pending of reads.dirty) if (!demand.has(pending)) reads.dirty.delete(pending);
    for (const id of ids) if (demand.has(id)) reads.dirty.add(id);
    if (reads.dirty.size && !reads.reading) void this.refreshShellPlacements(reads);
  }

  private readonly placementDemand = computed(() => new Set([
    ...this.ports.running().filter(row => row.state === "running").map(row => row.id),
    ...[...this.ports.holds().values()].flatMap(fact => fact.executionId ? [fact.executionId] : []),
  ]));

  private async refreshShellPlacements(reads: NonNullable<ShellActivity["placementReads"]>): Promise<void> {
    const { handle, epoch, cancel, dirty } = reads;
    const current = () => this.placementReads === reads && !cancel.cancelled && scopeMatches(reads, this.handle.peek(), handle.liveEpoch()) && this.route.peek().view === "conversation" && this.connection.peek() === "connected";
    reads.reading = true;
    try {
      for (const id of dirty) {
        if (!current()) break;
        dirty.delete(id);
        if (!this.placementDemand.peek().has(id)) continue;
        const out = await this.ops.shellPlacement(handle.threadId, id, { cancel });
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
    const outputs = new Map(this.outputs.peek());
    if (next) outputs.set(id, next); else outputs.delete(id);
    this.outputs.value = outputs;
  }

  releaseOutputWatches(): void {
    for (const id of this.watchedOutputs.keys()) this.releaseOutput(id);
    this.watchedOutputs.clear();
  }

  private releaseOutput(id: string): void {
    const active = this.outputReads.get(id);
    this.outputReads.delete(id);
    if (!this.retainedOutputs.peek(id)) this.writeOutput(id);
    active?.cancel.cancel();
    this.watchedOutputs.get(id)?.unpin();
  }

  clearOutputs(keepWatches = false): void {
    if (keepWatches) {
      for (const id of this.watchedOutputs.keys()) this.releaseOutput(id);
      for (const watch of this.watchedOutputs.values()) { watch.state = undefined; watch.inWork = false; }
    } else this.releaseOutputWatches();
    this.retainedOutputs.clear();
    if (keepWatches) for (const [id, watch] of this.watchedOutputs) watch.unpin = this.retainedOutputs.pin(id);
    this.outputs.value = new Map();
  }

  private outputStamp(): string {
    const handle = this.handle.peek();
    return JSON.stringify([handle?.threadId, handle?.historyTick.peek()]);
  }

  /** A step pins its retained output. Only owner-confirmed complete results skip a read. */
  watchOutput(executionId: string): () => void {
    let watch = this.watchedOutputs.get(executionId);
    if (watch) watch.count++;
    else {
      this.retainedOutputs.touch(executionId);
      const observation = this.shellObservations.peek().get(executionId);
      watch = { count: 1, state: observation?.outputState, inWork: observation?.workState !== undefined, unpin: this.retainedOutputs.pin(executionId) };
      this.watchedOutputs.set(executionId, watch);
      const retained = this.retainedOutputs.get(executionId);
      if (retained?.completeAt !== this.outputStamp()) void this.readOutput(executionId);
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

  private async readOutput(executionId: string): Promise<void> {
    const current = this.outputReads.get(executionId);
    if (current) { current.changed = true; return; }
    const cancel = new Cancel();
    const read = { cancel, changed: false };
    this.outputReads.set(executionId, read);
    const forget = this.ports.threadCancel().add(() => cancel.cancel());
    try {
      do {
        read.changed = false;
        await this.readOutputPages(executionId, cancel);
      } while (read.changed && this.retainedOutputs.peek(executionId)?.completeAt === undefined && !cancel.cancelled && this.outputReads.get(executionId) === read);
    } finally {
      forget();
      if (this.outputReads.get(executionId) === read) this.outputReads.delete(executionId);
    }
  }

  private async readOutputPages(id: string, cancel: Cancel): Promise<void> {
    const cur = this.outputs.peek().get(id);
    let walk = initialOutputWalk();
    let error: string | undefined;
    let expired = false;
    const stamp = this.outputStamp();
    const current = () => !cancel.cancelled && this.outputReads.get(id)?.cancel === cancel;
    const bytes = (payload: string, ranges: readonly StderrRange[], next?: string) =>
      96 + retainedStringBytes(id) + retainedStringBytes(payload) + ranges.length * 48 + (next === undefined ? 0 : retainedStringBytes(next));
    const reservation = this.data.retainedBudget.reserve(bytes(walk.text, walk.stderr, walk.cursor), () => {}, true)!;
    const releaseOnCancel = cancel.add(() => {
      reservation.release();
      if (this.outputReads.get(id)?.cancel === cancel && this.outputs.peek().get(id)?.loading) this.writeOutput(id);
    });
    try {
      if (!cur) this.writeOutput(id, { text: "", loading: true, error: undefined });
      while (current()) {
        const out = await this.ops.shellRead({ execution_id: id, segments: true, ...(walk.cursor !== undefined && { cursor: walk.cursor }) }, { cancel });
        if (!current()) return;
        if (!out.ok) {
          if (out.error.kind === "cancelled") return;
          expired = out.error.kind === "owner" && out.error.code === "output_expired";
          error = out.error.message;
          break;
        }
        const step = acceptOutputPage(walk, id, out.value);
        if (step.kind === "refused") { error = step.error; break; }
        reservation.resize(bytes(walk.text, walk.stderr, step.cursor) + retainedStringBytes(out.value.text) + (out.value.stderr?.length ?? 0) * 48);
        walk = appendOutputPage(walk, out.value, step.cursor);
        if (!step.more) break;
      }
      if (!current()) return;
      const text = error === undefined ? walk.text : expired ? "" : cur?.text ?? "";
      const stderr = error === undefined ? walk.stderr : expired ? [] : cur?.stderr ?? [];
      const completeAt = walk.complete && error === undefined ? stamp : undefined;
      const ranges = stderr.length ? stderr : undefined;
      const next: OutputState = { text, loading: false, error, ...(ranges && { stderr: ranges }), ...(expired && { expired }) };
      if (cur && cur.text === next.text && !cur.loading && cur.error === next.error && cur.expired === next.expired &&
          cur.stderr?.length === ranges?.length && (!ranges || ranges.every(({ start, end }, i) => cur.stderr?.[i]?.start === start && cur.stderr?.[i]?.end === end))) {
        const retained = this.retainedOutputs.get(id);
        if (retained) retained.completeAt = completeAt;
        return;
      }
      const finalBytes = bytes(text, stderr) + (error ? retainedStringBytes(error) : 0);
      batch(() => {
        // The staged bytes become the published result, without charging both.
        reservation.release();
        if (this.retainedOutputs.set(id, { completeAt }, finalBytes)) this.writeOutput(id, next);
      });
    } finally {
      releaseOnCancel();
      reservation.release();
    }
  }

}

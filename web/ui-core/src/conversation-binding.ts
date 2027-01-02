import { batch, computed, signal, untracked, type ReadonlySignal, type Signal } from "@preact/signals-core";

import { Cancel, CAPABILITY_HISTORY_WINDOW_PLACEMENT, type MessageHeldBy, type ShellboyData, type ThreadHandle } from "../../data/src";
import { HISTORY_IMAGE_CAPABILITY } from "../../data/src/history-image";
import { delegatedToolStep, materializeHistoryPresentation, type ConversationRow } from "./conversation";
import { projectHistoryWindowItems } from "./conversation-items";
import { captureConversationInput, createConversationIdentity } from "./conversation-input";
import type { DesignScheduler } from "./design";
import { observeHistoryBranchMarks } from "./history-branch-marks";
import { senderFact } from "../../data/src/sender";
import { HistoryBodies, readHistoryBody, type BodyState, type RetainedBodies } from "./history-bodies";
import type { Lang, Translate } from "./i18n";
import { givenAnswerAdmission } from "./given-answer";
import type { ConnectionView, OwnSend } from "./model";
import { ownSendPresentation, projectDeferredOwnInputs } from "./own-send-presentation";
import { ShellActivity, type RetainedShellOutputs } from "./shell-activity";
import { threadControls } from "./status";
import { projectThread } from "./threads";
import { threadWork } from "./work";
import { bodyHydrates } from "./viewport-planner";
import { ConversationWindow, type WindowAcceptedSnapshot } from "./window";

const HISTORY_SCOPE = "history";

const assistantsByRows = new WeakMap<readonly import("../../data/src").HistoryItem[], import("../../data/src").HistoryItem | undefined>();
function latestAssistant(rows: readonly import("../../data/src").HistoryItem[]) {
  if (!assistantsByRows.has(rows)) {
    let candidate: import("../../data/src").HistoryItem | undefined;
    for (let i = rows.length - 1; i >= 0 && !candidate; i--) if (rows[i]?.kind === "assistant_response") candidate = rows[i];
    assistantsByRows.set(rows, candidate);
  }
  return assistantsByRows.get(rows);
}

type Ports = {
  data: ShellboyData;
  scheduler: DesignScheduler;
  bodies: RetainedBodies;
  translate(): Translate;
  language(): Lang;
  historySupported(): boolean;
  sends(): readonly OwnSend[];
  connection: ReadonlySignal<ConnectionView>;
  retainedShellOutputs: RetainedShellOutputs;
  shellSummary(): string;
  commit(snapshot: WindowAcceptedSnapshot, current: () => boolean): void;
};

/** The paused handle survives a route departure; its mounted reads do not. */
export class ConversationBinding {
  /** The person's presses on Work groups, in the order made; they live as long as this binding (Studio #747). */
  readonly workGroupChoices: Signal<ReadonlyMap<string, boolean>> = signal(new Map());
  readonly toolStepChoices: Signal<ReadonlyMap<string, boolean>> = signal(new Map());
  /** Where the person paused a film or a sound of this Thread, in seconds; gone when they leave it (Studio #769). */
  readonly mediaPlaces = new Map<string, number>();
  private shellScan?: { reader: ConversationWindow; rows: WindowAcceptedSnapshot['rows'] };
  readonly longReader = signal<ConversationWindow>();
  private threadReads = new Cancel();
  private readerTick = 0;
  readonly mounted = signal(true);
  readonly holdFacts = signal<ReadonlyMap<string, MessageHeldBy | null>>();
  private disposed = false;

  private readonly stops: (() => void)[] = [];
  readonly shellActivity: ShellActivity;

  readonly savedMessageIds = computed(() => new Set((this.longReader.value?.acceptedView.current.displayPlan?.entries ?? [])
    .flatMap(entry => entry.item.source.nodeId ? [entry.item.source.nodeId] : [])));
  readonly summary = computed(() => this.ports.data.threadRows.value.get(this.threadId));
  readonly row = computed(() => { const summary = this.summary.value; return summary && projectThread(summary); });
  readonly missingThread = computed(() => {
    const error = this.handle.detail.value.error;
    return error?.kind === "owner" && error.code === "thread_not_found" ? error : undefined;
  });
  readonly controls = computed(() => {
    const { data } = this.ports, owner = data.owner.value, execution = data.execution.value;
    return threadControls({ threadId: this.threadId, summary: this.summary.value,
      execution: execution?.owned && execution.threadId === this.threadId ? execution : undefined,
      detail: this.handle.detail.value.value ?? "reading",
      ownerId: this.ports.connection.value === "connected" && owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined });
  });
  readonly rows = computed(() => {
    const reader = this.longReader.value;
    reader?.version.value;
    return reader ? materializeHistoryPresentation(reader.rangeItems(), this.shellActivity.shells.value, reader.acceptedView.peek().revision ?? 0).rows : [];
  });
  readonly senderIds = computed(() => {
    const reader = this.longReader.value;
    reader?.version.value;
    return reader?.rangeItems().flatMap(item => {
      const sender = senderFact(item.provenance?.sender);
      const notice = item.provenance?.notification;
      const ids = sender.kind === "model" ? [sender.threadId] : [];
      if (item.kind === "event" && notice?.kind === "reply_recovery_wait") ids.push(notice.thread_id);
      return ids;
    }) ?? [];
  });
  readonly rowMarks: ReturnType<typeof observeHistoryBranchMarks>["value"];
  private readonly openCalls = computed(() => this.ports.data.openCalls(this.threadId));
  readonly work = computed(() => {
    const { handle, ports } = this;
    const modelStep = this.summary.value?.activity === "awaiting_model"
      ? { model: handle.detail.value.value?.model ?? undefined } : undefined;
    return threadWork({ read: handle.work.value, shells: handle.panelReads.shellRows.value, shellSummary: ports.shellSummary(),
      savedMessageIds: this.savedMessageIds.value, messageBodies: handle.workBodies.value,
      connected: ports.data.owner.value.state === "connected" && ports.connection.value === "connected", calls: this.openCalls.value, modelStep });
  });

  constructor(readonly handle: ThreadHandle, private readonly ports: Ports) {
    const marks = observeHistoryBranchMarks(ports.data, ports.data.operations, this);
    this.rowMarks = marks.value;
    this.own(marks.close);
    this.shellActivity = new ShellActivity({ data: ports.data, handle: signal(handle), shown: this.mounted,
      connection: () => ports.connection, accepted: () => this.longReader.value?.acceptedView.current.rows ?? [],
      running: () => this.work.value.running.filter(row => !row.call), retained: ports.retainedShellOutputs,
      holds: () => [...(this.holdFacts.value?.values() ?? [])].flatMap(hold => hold?.kind === "foreground_shell" ? [hold.execution_id] : []), threadCancel: () => this.threadReads });
  }

  own(stop: () => void): void { if (this.disposed) stop(); else this.stops.push(stop); }

  start(): void {
    this.shellActivity.bind(this.stops);
  }
  get context() { return this.handle.context; }
  get threadId() { return this.handle.threadId; }

  pause(): void {
    this.unmount(true);
    this.handle.pause();
  }

  resume(): void {
    batch(() => {
      this.handle.resume();
      this.mounted.value = true;
    });
  }

  dispose(remember: boolean): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const stop of this.stops.splice(0)) stop();
    this.unmount(remember);
    this.handle.close();
  }

  private unmount(remember: boolean): void {
    this.mounted.value = false;
    this.mediaPlaces.clear();
    this.shellActivity.releaseOutputWatches();
    this.shellActivity.retireScope();
    this.threadReads.cancel();
    this.threadReads = new Cancel();
    this.releaseReader(remember);
  }

  capture(request: () => boolean): () => boolean {
    const scope = this.threadReads;
    const epoch = this.handle.liveEpoch();
    return () => !this.disposed && this.mounted.peek() && this.threadReads === scope && this.handle.liveEpoch() === epoch
      && request();
  }

  private releaseReader(remember = true): void {
    const reader = this.longReader.peek();
    batch(() => {
      this.shellScan = undefined;
      this.longReader.value = undefined;
      reader?.dispose(remember);
    });
  }

  syncHistory(): void {
    if (this.disposed || !this.mounted.value) return;
    const h = this.handle;
    const cur = this.longReader.peek();
    // Live epoch qualifies reads, not the selected Thread's mounted History.
    h.liveEpochSignal.value;
    if (!this.ports.historySupported()) {
      cur?.pauseOwner();
      return;
    }
    const readerForSelection = this.longReader.peek();
    if (readerForSelection?.resumeOwner(h)) {
      this.readerTick = h.historyTick.value;
      return;
    }
    if (!this.longReader.peek()) {
      this.readerTick = h.historyTick.peek();
      const scheduler = this.ports.scheduler;
      const reader: ConversationWindow = new ConversationWindow({ read: (args, cancel) => {
        if (!this.ports.data.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW_PLACEMENT)) return h.readWindow(args, cancel);
        const ids = this.ports.sends().map(row => row.operationId);
        const snapshot = reader.acceptedView.peek();
        const terminal_reply_id = snapshot.outstandingReplyId;
        return h.readWindow({ ...args, include_placement: true, outstanding_operation_ids: ids, terminal_reply_id }, cancel);
      } }, {
        answerAdmission: givenAnswerAdmission(this.ports.language, this.ports.translate, async (id, cancel) => {
          const result = await this.ports.data.operations.messageGet(id, h.context, { cancel });
          return result.ok ? result.value.answerSchema : undefined;
        }),
        ownerPlacement: () => this.ports.data.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW_PLACEMENT),
        historyImages: () => this.ports.data.capabilities.peek().includes(HISTORY_IMAGE_CAPABILITY),
        bodyStore: this.ports.bodies, budget: this.ports.data.retainedBudget, cache: h.readCache, scope: h.threadId,
        setTimer: (callback, ms) => scheduler.timeout(callback, ms),
      });
      reader.bindCurrentThread(h);
      reader.bindConversationInput((snapshot, replacement, retiring) => this.captureWindowConversation(reader, h, snapshot, replacement, retiring),
        snapshot => this.ports.commit(snapshot, this.capture(() => this.longReader.peek() === reader && reader.acceptedView.isCurrent(snapshot)
          && snapshot.displayPlan?.capability === reader.acceptedView.currentCapability)));
      this.longReader.value = reader;
      reader.refreshConversationInput(reader.acceptedView.peek());
    }
    const tick = h.historyTick.value; // a hint: publish semantic facts before waking the reader
    const tickChanged = tick !== this.readerTick;
    if (tickChanged) this.readerTick = tick;
    const reader = this.longReader.peek()!;
    const offered = tickChanged ? h.takeHistoryOffer() : undefined;
    const applied = offered !== undefined && untracked(() => reader.applyHistoryImage(offered));
    this.composeWindowDisplay(reader, h);
    this.retainReaderToolState(reader);
    if (tickChanged && !applied && this.longReader.peek() === reader && !this.disposed) reader.changed();
  }

  private windowConversationSource(reader: ConversationWindow, handle: ThreadHandle, snapshot: WindowAcceptedSnapshot, replacement?: readonly import("../../data/src/handoff").HandoffRecord[]) {
    const scope = HISTORY_SCOPE;
    const capability = reader.acceptedView.currentCapability;
    const current = this.capture(() => this.longReader.peek() === reader && reader.acceptedView.currentCapability === capability);
    const records = replacement ?? handle.handoff.value;
    const cohort = this.ports.sends();
    const identity = createConversationIdentity({ scope, rows: snapshot.rows, revision: snapshot.revision, records, current: current() }, cohort);
    return { scope, current, records, cohort, identity };
  }

  private captureWindowConversation(reader: ConversationWindow, handle: ThreadHandle, snapshot: WindowAcceptedSnapshot, replacement?: readonly import("../../data/src/handoff").HandoffRecord[], retiring?: ReadonlySet<string>) {
    const { scope, current, records, cohort, identity } = this.windowConversationSource(reader, handle, snapshot, replacement);
    const input = captureConversationInput(snapshot, { scope, threadId: handle.threadId, records, current, retiring });
    const decide = (projection: typeof input.projection, matched?: ReturnType<typeof ownSendPresentation>["deferredInputs"]) =>
      ownSendPresentation(current() ? cohort : [], snapshot.rows, input.liveTail ?? [], projection, snapshot.placement, snapshot.ownerPlacement, matched);
    const base = decide(input.projection);
    const projection = base.deferredInputs ? projectDeferredOwnInputs(input.projection, base.deferredInputs) : input.projection;
    const decision = base.deferredInputs ? decide(projection, base.deferredInputs) : base;
    return { ...input, identity, projection,
      decision: { cohortVersion: cohort, localRegion: decision },
      isCurrent: () => current() && (replacement !== undefined || handle.handoff.peek() === input.identity.records) };
  }

  private composeWindowDisplay(reader: ConversationWindow, handle: ThreadHandle): void {
    const snapshot = reader.acceptedView.peek();
    if (!reader.acceptedView.isCurrent(snapshot)) return;
    reader.refreshConversationInput(snapshot, () => this.windowConversationSource(reader, handle, snapshot).identity);
    const currentSnapshot = reader.acceptedView.peek();
    const tailComplete = currentSnapshot.total === 0 || currentSnapshot.range?.last === currentSnapshot.total - 1;
    const candidate = tailComplete ? latestAssistant(currentSnapshot.rows) : undefined;
    // The newest prose prefix, and every held reply the tail planner keeps until its body is complete.
    const demand = new Set(currentSnapshot.replyBodies);
    if (candidate?.node_id && bodyHydrates(candidate)) demand.add(candidate.node_id);
    for (const node of demand) {
      const key = HistoryBodies.key(node);
      // Body cleanup is not new demand. A later accepted-view observation can resume an abandoned prefix.
      const cached = reader.bodies.peek(key);
      if (reader.bodies.reading(key) || cached?.error || cached?.text !== undefined && cached.continuation === undefined) continue;
      void this.loadBody(node, { handle, reader, kind: "typed" });
    }
  }

  /** Keep expansion choices only for saved steps still held in the reader. */
  private retainReaderToolState(w: ConversationWindow): void {
    const { rows } = w.acceptedView.current;
    const previous = this.shellScan;
    if (previous?.reader === w && previous.rows === rows) return;
    this.shellScan = { reader: w, rows };
    if (!this.toolStepChoices.peek().size) return;
    const held = w.heldItems();
    const steps = new Set(held.flatMap(item => (item.executions ?? []).map(step => step.execution_id)));
    if (this.toolStepChoices.peek().size) {
      const { projection } = projectHistoryWindowItems({ nodes: held, revision: w.acceptedView.current.revision ?? 0 });
      for (const item of projection.items) {
        const step = delegatedToolStep(item);
        if (step) steps.add(step.executionId);
      }
    }
    this.retainToolState(materializeHistoryPresentation(w.rangeItems()).rows, steps);
  }

  /** Expansion choices live no longer than the history they describe. */
  retainToolState(rows: readonly ConversationRow[], heldSteps?: ReadonlySet<string>): void {
    const groups = rows.filter((row) => row.type === "steps");
    const steps = heldSteps ?? new Set(groups.flatMap((row) => row.steps.map((step) => step.executionId)));
    const choices = this.toolStepChoices.peek();
    const keptChoices = new Map([...choices].filter(([id]) => steps.has(id)));
    if (keptChoices.size !== choices.size) this.toolStepChoices.value = keptChoices;
  }

  bodyState(nodeId: string, identity?: string): BodyState | undefined {
    return this.longReader.value?.bodies.get(nodeId, identity);
  }

  async loadBody(nodeId: string, expected?: { handle?: ThreadHandle; reader?: ConversationWindow; kind: "deferred" | "typed"; identity?: string }, panel?: HistoryBodies): Promise<void> {
    const handle = this.handle;
    const reader = expected !== undefined && Object.prototype.hasOwnProperty.call(expected, "reader") ? expected.reader : this.longReader.peek();
    const bodies = panel ?? reader?.bodies;
    if (this.disposed || !this.mounted.peek() || (expected?.handle && expected.handle !== handle) || !bodies || this.longReader.peek() !== reader || (!panel && reader && !reader.ownerReadReady)) return;
    const position = { nodeId, ordinal: panel ? undefined : reader?.acceptedView.peek().rows.find(row => row.node_id === nodeId)?.selection?.ordinal };
    const autoQualified = () => {
      if (reader === undefined) return false;
      const snapshot = reader.acceptedView.peek();
      if (!reader.acceptedView.isCurrent(snapshot)) return false;
      if (snapshot.replyBodies?.includes(nodeId)) return true;
      if (snapshot.range?.last !== snapshot.total - 1) return false;
      const newest = [...snapshot.rows].reverse().find(row => row.kind === "assistant_response");
      return newest?.node_id === nodeId && newest.items !== null && newest.items !== undefined && newest.items.length > 0 && newest.items.every(item => item.kind === "text");
    };
    if (expected?.kind === "typed" && reader !== undefined) {
      const row = reader.acceptedView.peek().rows.find(row => row.node_id === nodeId);
      if (!row || !row.items || row.items.length === 0 || !row.items.every(item => item.kind === "text") || expected.handle !== undefined && !autoQualified()) return;
    }
    const mounted = this.capture(() => this.longReader.peek() === reader);
    const current = (token: { manualAuthorized: boolean }) => mounted()
      && (expected === undefined || (reader !== undefined
        ? reader.acceptedView.isCurrent(reader.acceptedView.peek()) && reader.acceptedView.peek().rows.some((row) => row.node_id === nodeId
          && (expected.kind === "deferred" ? row.items === null : row.items !== null && row.items !== undefined && row.items.length > 0 && row.items.every((item) => item.kind === "text") && (expected.identity === undefined ? (token.manualAuthorized || expected.handle === undefined || autoQualified()) : row.items.some((item) => item.item_identity === expected.identity))))
        : false));
    await readHistoryBody(this.ports.data.operations, handle.context, bodies, position, this.ports.translate,
      { identity: expected?.identity, manual: expected?.handle === undefined, current, lifetime: panel ? undefined : this.threadReads });
  }
}

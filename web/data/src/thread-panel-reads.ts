import { OUTPUTS_CAPABILITY, outputsEmpty, type OutputsCut } from "./outputs-cut";
import { OutputsObservation } from "./outputs-observation";
import { computed, effect, signal, untracked, type ReadonlySignal } from "@preact/signals-core";
import { AttachmentSection } from "./attachment-section";
import { ArtifactObservation } from "./artifacts";
import type { ThreadContext } from "./owner-context";
import { PageRun } from "./page-run";
import type { ContextCommand, ShellEntry, WorkItem } from "./protocol";
import { ReplyPages } from "./replies";
import type { ShellboyData } from "./store";

type ShellDemand = readonly [id: string, state: string | undefined];

/** Panel reads live on the store's existing Thread entry, never on a selection. */
export class ThreadPanelReads {
  readonly replies: ReplyPages;
  readonly attachments: AttachmentSection;
  readonly artifacts: ArtifactObservation;
  readonly commands: PageRun<ContextCommand>;
  readonly shells: PageRun<ShellEntry>;
  private readonly committedOutputs = signal<{ instance: string; context: ThreadContext; observation: OutputsObservation } | undefined>(undefined);
  private readonly committedCut = computed(() => {
    const outputs = this.committedOutputs.value;
    const owner = this.data.owner.value;
    return outputs && (owner.state !== "connected" || owner.info.instance_id === outputs.instance) ? outputs : undefined;
  });
  readonly outputArtifacts = computed(() => this.outputPage("artifacts", cut => cut.artifacts) ?? this.artifacts.list.state.value);
  readonly outputAttachments = computed(() => this.outputPage("attachments", cut => cut.attachments) ?? this.attachments.state.value);
  private outputPage<Row>(kind: "artifacts" | "attachments", select: (cut: OutputsCut) => { items: readonly Row[]; complete: boolean }) {
    const outputs = this.committedCut.value;
    if (!outputs) return;
    const state = outputs.observation.state.value;
    const cut = state.cut && select(state.cut);
    const part = state.continuation?.[kind];
    return { context: outputs.context, items: cut?.items ?? [], loaded: cut !== undefined, loading: !cut && !state.error,
      complete: cut?.complete && !part?.cursor, error: state.error ?? part?.error, emptyAllowed: outputsEmpty(cut) && !part?.cursor,
      cursor: part?.cursor, loadingMore: part?.loading, refreshing: !!cut && state.loading, transportReady: this.data.owner.value.state === "connected" };
  }

  moreOutputs(kind: "artifacts" | "attachments"): void {
    if (this.data.owner.peek().state !== "connected") return;
    const observation = this.committedCut.peek()?.observation;
    if (observation) void observation.more(kind);
    else if (kind === "artifacts") void this.artifacts.list.more();
    else this.attachments.more();
  }

  observeOutputs(context: ThreadContext): () => void {
    let actual: (() => void) | undefined;
    let prior: string | undefined;
    const stop = effect(() => {
      const owner = this.data.owner.value;
      const capable = this.data.capabilities.value.includes(OUTPUTS_CAPABILITY);
      if (owner.state !== "connected") return;
      const instance = owner.info.instance_id;
      const mode = `${instance}:${capable}`;
      if (prior === mode) return;
      prior = mode;
      untracked(() => {
        actual?.();
        if (!capable || !instance) {
          this.committedOutputs.value = undefined;
          actual = undefined;
          return;
        }
        const retained = this.committedOutputs.peek();
        const observation = retained?.instance === instance && retained.context === context ? retained.observation
          : new OutputsObservation(instance, cancel => this.data.operations.outputsWindow(context, { cancel }), {
            artifacts: (cursor, cancel) => this.data.operations.artifactList(context, cursor, { cancel }),
            attachments: (cursor, cancel) => this.data.operations.attachmentList(context, cursor, { cancel }),
          });
        this.committedOutputs.value = { instance, context, observation };
        actual = this.data.watchOutputs(context.threadId, observation);
      });
    });
    return () => { stop(); actual?.(); };
  }

  private readonly placement = signal<ReadonlyMap<string, ShellEntry>>(new Map());
  readonly shellRows = computed(() => new Map([
    ...this.shells.state.value.items.map(row => [row.execution_id, row] as const), ...this.placement.value,
  ]));

  publishPlacement(rows: ReadonlyMap<string, ShellEntry>): void { this.placement.value = rows; }

  private readonly shellDemands = signal<ReadonlyMap<object, ReadonlySignal<readonly ShellDemand[]> | undefined>>(new Map());
  private stopShellDemand?: () => void;

  constructor(private readonly data: ShellboyData, private readonly acceptedWork?: ReadonlySignal<{ value?: { items: readonly WorkItem[] } }>) {
    this.replies = new ReplyPages(data);
    this.attachments = new AttachmentSection(data);
    this.artifacts = new ArtifactObservation(data);
    this.commands = new PageRun(data, row => row.name, "Invalid Context commands continuation");
    this.shells = new PageRun(data, row => row.execution_id, "Invalid shell continuation");
  }

  observeCommands(context: ThreadContext): () => void {
    return this.commands.share(context, async (cursor, cancel, lease) => {
      const out = await this.data.operations.contextList(context, cursor, { cancel, retain: { scope: context.threadId, lease } });
      return out.ok ? { ok: true, value: { page: out.value } } : out;
    });
  }

  observeShells(context: ThreadContext, history?: ReadonlySignal<readonly ShellDemand[]>): () => void {
    const key = {};
    this.shellDemands.value = new Map(this.shellDemands.peek()).set(key, history);
    this.stopShellDemand ??= this.bindShellDemand(context);
    return () => {
      const demands = new Map(this.shellDemands.peek());
      if (!demands.delete(key)) return;
      this.shellDemands.value = demands;
      if (!demands.size) { this.stopShellDemand?.(); this.stopShellDemand = undefined; }
    };
  }

  private bindShellDemand(context: ThreadContext): () => void {
    let release: (() => void) | undefined;
    let prior: string | undefined;
    let owner: ReturnType<ShellboyData["owner"]["peek"]> | undefined;
    const stop = effect(() => {
      const current = this.data.owner.value;
      const demand = new Map<string, string | undefined>();
      for (const source of this.shellDemands.value.values()) {
        for (const [id, state] of source?.value ?? []) demand.set(id, state);
      }
      for (const item of this.acceptedWork?.value.value?.items ?? []) {
        if (item.kind === "shell" && item.execution_id) demand.set(item.execution_id, item.state);
      }
      const next = JSON.stringify([...demand].sort(([a], [b]) => a.localeCompare(b)));
      untracked(() => {
        if (current.state !== "connected") return;
        if (release && owner !== current) { release(); release = undefined; }
        if (!release && demand.size) {
          owner = current;
          release = this.shells.share(context, async (cursor, cancel, lease) => {
            const out = await this.data.operations.shellList(context, { limit: 200, ...(cursor !== undefined && { cursor }) }, { cancel, retain: { scope: context.threadId, lease } });
            return out.ok ? { ok: true, value: { page: out.value } } : out;
          }, false);
        } else if (release && demand.size && next !== prior) {
          // Owner hints renew Work upstream; only a changed accepted execution cut renews this list.
          this.shells.reconcile();
        }
        prior = next;
      });
    });
    return () => { stop(); release?.(); };
  }

  close(): void {
    this.stopShellDemand?.();
    this.stopShellDemand = undefined;
    this.shellDemands.value = new Map();
    this.committedOutputs.peek()?.observation.suspend();
    this.committedOutputs.value = undefined;
    this.replies.close(); this.attachments.close(); this.artifacts.close(); this.commands.close(); this.shells.close();
  }
}

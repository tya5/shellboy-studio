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
        // The run follows the owner itself: a new instance keeps its cut and reads once, another data directory
        // empties it (#603). This binding starts it once and never binds it again for an owner change.
        if (!release && demand.size) {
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
    this.replies.close(); this.attachments.close(); this.artifacts.close(); this.commands.close(); this.shells.close();
  }
}

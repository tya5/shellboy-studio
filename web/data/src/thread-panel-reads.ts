import { computed, signal } from "@preact/signals-core";
import { AttachmentSection } from "./attachment-section";
import { ArtifactObservation } from "./artifacts";
import type { ThreadContext } from "./owner-context";
import { PageRun } from "./page-run";
import type { ContextCommand, ShellEntry } from "./protocol";
import { ReplyPages } from "./replies";
import type { ShellboyData } from "./store";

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

  constructor(private readonly data: ShellboyData) {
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

  renewShells(): void {
    if (!this.shells.state.peek().loading) this.shells.reconcile();
  }

  observeShells(context: ThreadContext): () => void {
    return this.shells.share(context, async (cursor, cancel, lease) => {
      const out = await this.data.operations.shellList(context, { limit: 200, ...(cursor !== undefined && { cursor }) }, { cancel, retain: { scope: context.threadId, lease } });
      return out.ok ? { ok: true, value: { page: out.value } } : out;
    }, false);
  }

  close(): void {
    this.replies.close(); this.attachments.close(); this.artifacts.close(); this.commands.close(); this.shells.close();
  }
}

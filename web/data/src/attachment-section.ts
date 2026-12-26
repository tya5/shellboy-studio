import type { AttachmentDetails, ShellboyData, ThreadContext } from "./index";
import { PageRun } from "./page-run";

export class AttachmentSection {
  private readonly pages: PageRun<AttachmentDetails>;
  readonly state: PageRun<AttachmentDetails>["state"];

  constructor(private readonly data: ShellboyData) {
    this.pages = new PageRun(data, row => row.attachment_id, "Invalid attachment continuation");
    this.state = this.pages.state;
  }

  observe(thread: ThreadContext): () => void {
    return this.pages.share(thread, async (cursor, cancel, lease) => {
      const out = await this.data.operations.attachmentList(thread, cursor, { cancel, retain: { scope: thread.threadId, lease } });
      return out.ok ? { ok: true, value: { page: out.value } } : out;
    }, true, "retain-on-disconnect");
  }

  more(): void { this.pages.more(); }
  /** Reads the list again after a failed read: its Section's Retry (#603). */
  refresh(): void { void (this.state.peek().loaded ? this.pages.refreshPrefix() : this.pages.refresh()); }
  close(): void { this.pages.close(); }
}

import type { AttachmentDetails, ShellboyData, ThreadContext } from "../../data/src";
import { PageRun } from "../../data/src/page-run";

export class AttachmentSection {
  private readonly pages: PageRun<AttachmentDetails>;
  readonly state: PageRun<AttachmentDetails>["state"];

  constructor(private readonly data: ShellboyData) {
    this.pages = new PageRun(data, row => row.attachment_id, "Invalid attachment continuation");
    this.state = this.pages.state;
  }

  observe(thread: ThreadContext): () => void {
    return this.pages.observe(thread, async (cursor, cancel, lease) => {
      const out = await this.data.operations.attachmentList(thread, cursor, { cancel, retain: { scope: thread.threadId, lease } });
      return out.ok ? { ok: true, value: { page: out.value } } : out;
    });
  }

  more(): void { this.pages.more(); }
  close(): void { this.pages.close(); }
}

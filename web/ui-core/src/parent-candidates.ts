import type { ShellboyData, ThreadSummary } from "../../data/src";
import { PageRun, type PageRunStore } from "../../data/src/page-run";
import { LIST_READ_SCOPE } from "../../data/src/read-cache";
import { PAGE_LIMIT } from "../../data/src/store";

/**
 * The move picker's own Thread read (Studio issue 587): every live Thread, a page at a time, with the filter
 * sent to Core as `query`. Shown rows stay until the next filter's page replaces them.
 */
/** What the picker's read uses; a screen's data is enough (Studio 558 step 12). */
export type ParentCandidatesStore = PageRunStore & Pick<ShellboyData, "watchListHints" | "operations">;

export class ParentCandidates {
  private readonly pages: PageRun<ThreadSummary>;
  private query = "";

  constructor(private readonly data: ParentCandidatesStore) {
    this.pages = new PageRun(data, row => row.thread_id, "Invalid Thread list continuation");
  }

  get state() { return this.pages.state; }

  observe(): () => void {
    return this.pages.observe(this.data.watchListHints, async (cursor, cancel, lease) => {
      const out = await this.data.operations.threadList({ order: "created", limit: PAGE_LIMIT,
        ...(this.query ? { query: this.query } : {}), ...(cursor !== undefined ? { cursor } : {}) },
      { cancel, retain: { scope: LIST_READ_SCOPE, lease } });
      return out.ok ? { ok: true, value: { page: out.value } } : out;
    });
  }

  search(filter: string): void {
    const query = filter.trim();
    if (query === this.query) return;
    this.query = query;
    this.pages.reread();
  }

  more(): void { void this.pages.more(); }
  /** After a failure the shown rows may belong to an earlier filter, so the read starts again. */
  retry(): void { this.pages.reread(); }
}

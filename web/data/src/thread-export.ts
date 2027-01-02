import type { ShownFileUrl } from "./shown-files";
import { type BoundThread, type OwnerBinding, type ThreadContext } from "./owner-context";

type ExportSession = { instance: string; epoch: string };
type Target = ExportSession & { thread: ThreadContext };
export type ThreadExportOutcome = "saved" | "handedOff" | "cancelled" | "failed" | "notFound";
type Picker = (options: { suggestedName: string }) => Promise<{ createWritable(): Promise<WritableStream<Uint8Array>> }>;
/** File effects granted by the page that owns the same-origin bridge. */
export type PageFileEffects = {
  readonly pick?: Picker;
  request(path: "/artifact-content" | "/artifact-reveal" | "/thread-export" | `${ShownFileUrl}?save`, init: RequestInit): Promise<Response>;
  download(href: string, name: string): void;
};
const mediaType = "application/x-ndjson";

/** Same-origin export and download handoff for this store. */
export class ThreadExporter {
  constructor(private readonly binding: OwnerBinding, private readonly browser?: PageFileEffects) {}

  exportThread = async ({ thread, ...session }: Target, signal: AbortSignal): Promise<ThreadExportOutcome> =>
    this.binding.thread(thread, bound => this.exportBound(bound, session, signal), () => "failed" as const);

  private async exportBound(thread: BoundThread, target: ExportSession, signal: AbortSignal): Promise<ThreadExportOutcome> {
    const browser = this.browser;
    if (!browser) return "failed";
    const wire = { instance: target.instance, epoch: target.epoch, thread_id: thread.threadId };
    const name = `shellboy-thread-${wire.thread_id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80)}.jsonl`;
    try {
      signal.throwIfAborted();
      const pick = browser.pick;
      if (!pick) {
        browser.download(`/file-link?${new URLSearchParams(wire)}`, name);
        return "handedOff";
      }
      const handle = await pick({ suggestedName: name }).catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return undefined;
        throw error;
      });
      if (!handle) return "cancelled";
      signal.throwIfAborted();
      const response = await browser.request("/thread-export", {
        method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(wire),
      });
      if (response.status === 404 && response.headers.get("Content-Type") === "application/json") {
        const error: unknown = await response.json();
        return typeof error === "object" && error !== null && "code" in error && error.code === "thread_not_found"
          ? "notFound" : "failed";
      }
      if (!response.ok || !response.body || response.headers.get("Content-Type") !== mediaType) {
        await response.body?.cancel();
        return "failed";
      }
      let writable: WritableStream<Uint8Array>;
      try { writable = await handle.createWritable(); }
      catch (error) { await response.body.cancel(); throw error; }
      await response.body.pipeTo(writable, { signal });
      return "saved";
    } catch {
      return signal.aborted ? "cancelled" : "failed";
    }
  }
}

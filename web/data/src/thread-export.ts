import { handOffDownload } from "./file-links";

import { ownsThread, type OwnerContext, type ThreadContext } from "./owner-context";

type Target = { instance: string; epoch: string; thread: ThreadContext };
export type ThreadExportOutcome = "saved" | "handedOff" | "cancelled" | "failed" | "notFound";
type Picker = (options: { suggestedName: string }) => Promise<{ createWritable(): Promise<WritableStream<Uint8Array>> }>;
const mediaType = "application/x-ndjson";

/** Same-origin export and download handoff for this store. */
export class ThreadExporter {
  constructor(private readonly owner: OwnerContext) {}

  exportThread = async (target: Target, signal: AbortSignal, browser?: {
    pick?: Picker; request: typeof fetch; download: typeof handOffDownload;
  }): Promise<ThreadExportOutcome> => {
    if (!ownsThread(this.owner, target.thread)) return "failed";
    browser ??= {
      pick: (globalThis as { showSaveFilePicker?: Picker }).showSaveFilePicker?.bind(globalThis),
      request: globalThis.fetch.bind(globalThis),
      download: handOffDownload,
    };
    const wire = { instance: target.instance, epoch: target.epoch, thread_id: target.thread.threadId };
    const name = `shellboy-thread-${wire.thread_id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80)}.jsonl`;
    try {
      signal.throwIfAborted();
      if (!browser.pick) {
        browser.download(`/file-link?${new URLSearchParams(wire)}`, name);
        return "handedOff";
      }
      const handle = await browser.pick({ suggestedName: name }).catch((error: unknown) => {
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
  };
}

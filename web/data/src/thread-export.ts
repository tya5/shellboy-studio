import { saveFileLinkDownload } from "./file-links";

type Target = { instance: string; epoch: string; thread_id: string };
export type ThreadExportOutcome = "saved" | "handedOff" | "cancelled" | "tooLarge" | "failed";
type Picker = (options: { suggestedName: string }) => Promise<{ createWritable(): Promise<WritableStream<Uint8Array>> }>;
const FALLBACK_BYTES = 32 * 1024 * 1024;
const mediaType = "application/x-ndjson";

export async function exportThread(target: Target, signal: AbortSignal, browser = {
  pick: (globalThis as { showSaveFilePicker?: Picker }).showSaveFilePicker?.bind(globalThis),
  request: globalThis.fetch.bind(globalThis),
  download: saveFileLinkDownload,
}): Promise<ThreadExportOutcome> {
  const name = `shellboy-thread-${target.thread_id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80)}.jsonl`;
  try {
    signal.throwIfAborted();
    const handle = await browser.pick?.({ suggestedName: name }).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "AbortError") return undefined;
      throw error;
    });
    if (browser.pick && !handle) return "cancelled";
    signal.throwIfAborted();
    const response = await browser.request("/thread-export", {
      method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(target),
    });
    if (!response.ok || !response.body || response.headers.get("Content-Type") !== mediaType) {
      await response.body?.cancel();
      return "failed";
    }
    if (handle) {
      let writable: WritableStream<Uint8Array>;
      try { writable = await handle.createWritable(); }
      catch (error) { await response.body.cancel(); throw error; }
      await response.body.pipeTo(writable, { signal });
      return "saved";
    }
    const reader = response.body.getReader();
    const chunks: ArrayBuffer[] = [];
    let bytes = 0;
    try {
      while (true) {
        const result = await reader.read();
        if (result.done) break;
        bytes += result.value.byteLength;
        if (bytes > FALLBACK_BYTES) {
          await reader.cancel();
          return "tooLarge";
        }
        chunks.push(result.value.slice().buffer);
      }
    } finally { reader.releaseLock(); }
    signal.throwIfAborted();
    browser.download(new Blob(chunks, { type: mediaType }), name);
    return "handedOff";
  } catch {
    return signal.aborted ? "cancelled" : "failed";
  }
}

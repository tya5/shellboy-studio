import { expect, it, vi } from "vitest";
import { exportThread } from "../src/thread-export";

const target = { instance: "selected", epoch: "current", thread_id: "exact-thread" };
const respond = (body: BodyInit) => new Response(body, { headers: { "Content-Type": "application/x-ndjson" } });

it("reports saved only after the selected writable closes", async () => {
  let acknowledge!: () => void;
  let closing!: () => void;
  const closeStarted = new Promise<void>(resolve => { closing = resolve; });
  const heldClose = new Promise<void>(resolve => { acknowledge = resolve; });
  const write = vi.fn();
  const request = vi.fn(async () => respond("record\n"));
  const download = vi.fn();
  const pick = async () => ({ createWritable: async () => new WritableStream<Uint8Array>({
    write,
    close() { closing(); return heldClose; },
  }) });
  const settled = vi.fn();
  const result = exportThread(target, new AbortController().signal, { pick, request, download }).then(settled);
  await closeStarted;
  expect(request).toHaveBeenCalledWith("/thread-export", expect.objectContaining({ method: "POST", body: JSON.stringify(target) }));
  expect(write).toHaveBeenCalled();
  expect(settled).not.toHaveBeenCalled();
  acknowledge();
  await result;
  expect(settled).toHaveBeenCalledWith("saved");
  expect(download).not.toHaveBeenCalled();
});

it("aborts a chosen file on truncated transport rather than closing it", async () => {
  const abort = vi.fn();
  const close = vi.fn();
  const download = vi.fn();
  const pick = async () => ({ createWritable: async () => new WritableStream<Uint8Array>({ abort, close }) });
  const reply = new ReadableStream<Uint8Array>({ start(controller) { controller.error(new Error("owner lost")); } });
  expect(await exportThread(target, new AbortController().signal, { pick, request: async () => respond(reply), download })).toBe("failed");
  expect(abort).toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
});

it("hands a complete fallback to the browser without claiming a save", async () => {
  const download = vi.fn<(file: Blob, name: string) => void>();
  const result = await exportThread(target, new AbortController().signal, { pick: undefined, request: async () => respond("record\n"), download });
  expect(result).toBe("handedOff");
  expect(await download.mock.calls[0]?.[0].text()).toBe("record\n");
  expect(download.mock.calls[0]?.[1]).toBe("shellboy-thread-exact-thread.jsonl");
});

it("cancels a fallback exceeding the byte budget without delivering a partial file", async () => {
  const download = vi.fn();
  const cancel = vi.fn();
  const chunk = new Uint8Array(1024 * 1024);
  const reply = new ReadableStream<Uint8Array>({ pull(controller) { controller.enqueue(chunk); }, cancel });
  expect(await exportThread(target, new AbortController().signal, { pick: undefined, request: async () => respond(reply), download })).toBe("tooLarge");
  expect(cancel).toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
});

it("does not request an export when the picker is dismissed or the scope is retired during it", async () => {
  const request = vi.fn();
  const download = vi.fn();
  const abort = new AbortController();
  const dismissed = async () => { throw new DOMException("dismissed", "AbortError"); };
  expect(await exportThread(target, abort.signal, { pick: dismissed, request, download })).toBe("cancelled");
  const retired = async () => {
    abort.abort();
    return { createWritable: vi.fn() };
  };
  expect(await exportThread(target, abort.signal, { pick: retired, request, download })).toBe("cancelled");
  expect(request).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
});

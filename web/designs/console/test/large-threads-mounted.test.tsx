// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { summary } from "../../../data/test/harness";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { render } from "../../../test/mounted-render";
import { LargeThreads } from "../screens/LargeThreads";
import { OverlayHost } from "../system/components/OverlayHost";

function changed<T>(read: () => T | undefined): Promise<T> {
  return new Promise(resolve => {
    const check = () => { const value = read(); if (value !== undefined) { observer.disconnect(); resolve(value); } };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    check();
  });
}

it.each(["delete", "export"] as const)("holds exact focus and retires only the missing target reported by %s", async missingFrom => {
  const { t, model } = await fixtureModel({ desktop: true, operationEpoch: "epoch", ownerResponds: () => true });
  const host = document.body.appendChild(document.createElement("div"));
  const text = model.t.peek();
  const button = (label: string, root: ParentNode = host) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label);
  const row = (archive: boolean) => [...host.querySelectorAll<HTMLElement>(".setting-row")].find(el => el.textContent?.includes("Duplicate") && !!el.textContent.includes(text("largeThreads.archived")) === archive);
  const action = (label: string) => [...host.querySelectorAll<HTMLElement>(".setting-row")].find(el => el.textContent?.startsWith(text(label as Parameters<typeof text>[0])))?.querySelector("button");
  const click = (el: HTMLElement) => act(() => { el.focus(); el.click(); });
  const page = t.request("thread.list", call => (call.args as { order?: string }).order === "created");
  const bodyText = (value: string) => changed(() => document.body.textContent?.includes(value) ? true : undefined);
  const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  try {
    act(() => render(<OverlayHost><LargeThreads model={model} onBack={() => {}} /></OverlayHost>, host));
    t.ok((await page).id, { items: [
      { ...summary("one"), title: "Duplicate" },
      { ...summary("two"), title: "Duplicate", archived_at: "2026-12-06T12:00:00Z" },
    ] });
    const measure = await changed(() => button(text("largeThreads.all")));
    const size = t.request("thread.size", () => true);
    click(measure);
    const measuring = await size;
    expect(measuring.args).toEqual({ thread_id: "one" });
    const stop = await changed(() => button(text("largeThreads.stop")));
    expect(document.activeElement).toBe(stop);
    expect(row(false)?.textContent).toContain(text("largeThreads.rowMeasuring"));
    expect(row(true)?.textContent).not.toContain(text("largeThreads.rowMeasuring"));
    const cancel = t.request("operation.cancel", () => true);
    click(stop);
    const cancelling = await cancel;
    expect((document.activeElement as HTMLElement).getAttribute("role")).toBe("status");
    t.ownerError(cancelling.id, "invalid_state", "Not yet registered");
    await bodyText(text("largeThreads.finishBeforeStop", { name: "Duplicate" }));
    t.ok(measuring.id, { thread_id: "one", history_bytes: 1, bytes: { index_ref: 0, history: 1, total: 1 }, measured_at: "2026-12-06T12:00:00Z" });
    const returned = await changed(() => button(text("largeThreads.all")));
    expect(document.activeElement).toBe(returned);
    expect(t.calls("thread.size")).toHaveLength(1);

    click(row(true)!.querySelector("button")!);
    click(action("thread.trim")!);
    expect(model.route.peek()).toMatchObject({ view: "conversation", threadId: "two" });
    expect(model.pendingTrimReview.peek()).toEqual({ threadId: "two", instance: "i1", epoch: "epoch" });

    click(action("largeThreads.exportDelete")!);
    const exportButton = await changed(() => button(text("thread.trimExport"), document.body));
    vi.stubGlobal("showSaveFilePicker", undefined);
    click(exportButton);
    await bodyText(text("thread.trimExport.handedOff"));
    expect(download).toHaveBeenCalledOnce();
    expect(t.calls("thread.delete_set")).toHaveLength(0);
    const written = vi.fn();
    vi.stubGlobal("showSaveFilePicker", async () => ({ createWritable: async () => new WritableStream({ write: written }) }));
    vi.stubGlobal("fetch", async () => new Response("fixture bytes", { headers: { "Content-Type": "application/x-ndjson" } }));
    click(button(text("thread.trimExport"), document.body)!);
    await bodyText(text("thread.trimExport.saved"));
    expect(written).toHaveBeenCalled();
    expect(t.calls("thread.delete_set")).toHaveLength(0);
    if (missingFrom === "delete") {
      const preview = t.request("thread.delete_set_preview", () => true);
      click(button(text("largeThreads.reviewDelete"), document.body)!);
      const previewCall = await preview;
      expect(previewCall.args).toEqual({ thread_ids: ["two"] });
      expect(t.calls("thread.delete_set")).toHaveLength(0);
      t.ownerError(previewCall.id, "thread_not_found", "Exact target missing");
      await bodyText("Exact target missing");
    } else {
      vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
      click(button(text("thread.trimExport"), document.body)!);
      await bodyText(text("thread.trimExport.failed"));
      expect(button(text("thread.trimExport"), document.body)).toBeDefined();
      vi.stubGlobal("fetch", async () => Response.json({ code: "thread_not_found" }, { status: 404 }));
      click(button(text("thread.trimExport"), document.body)!);
      await bodyText(text("thread.trimExport.notFound"));
    }
    expect(row(true)).toBeUndefined();
    expect(row(false)).toBeDefined();
  } finally {
    vi.unstubAllGlobals(); download.mockRestore();
    act(() => render(null, host));
    host.remove(); model.dispose();
  }
});

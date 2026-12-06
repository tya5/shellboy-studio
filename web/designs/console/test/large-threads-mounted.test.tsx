// @vitest-environment happy-dom
import { computed, signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Operations } from "../../../data/src";
import type { exportThread } from "../../../data/src/thread-export";
import { summary } from "../../../data/test/harness";
import { ThreadExportReview } from "../../../ui-core/src/thread-export-review";
import { LargeThreadReview } from "../../../ui-core/src/large-threads";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { render } from "../../../test/mounted-render";
import { LargeThreadsView } from "../screens/LargeThreads";
import { ThreadHeader } from "../screens/ThreadHeader";
import { OverlayHost } from "../system/components/OverlayHost";

function held<T>() { let publish!: (value: T) => void; const receipt = new Promise<T>(r => { publish = r; }); return { publish, receipt }; }
const size = { total: 19, history: 12, measuredAt: "2026-12-06T12:00:00Z" };
const rows = [summary("one"), { ...summary("two"), archived_at: "2026-12-06T12:00:00Z" }].map(row => ({ ...row, title: "Duplicate" }));
const pendingSize = () => held<Awaited<ReturnType<Operations["threadSize"]>["promise"]>>();

it.each(["return", "disappears", "elsewhere"] as const)("keeps keyboard focus with its owner when the measure control %s", async disposition => {
  const { model } = await fixtureModel({ desktop: true, operationEpoch: "epoch" });
  const host = document.body.appendChild(document.createElement("div"));
  const t = model.t.peek();
  const heldSize = pendingSize();
  const review = new LargeThreadReview({ threadList: async () => ({ ok: true, value: { items: rows } }),
    threadSize: id => ({ promise: id === "two" ? heldSize.receipt : Promise.resolve({ ok: true, value: size }), stop: () => undefined }) }, signal(0), "i1", "epoch", () => true);
  const button = (key: Parameters<typeof t>[0]) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === t(key));
  const row = (archive: boolean) => [...host.querySelectorAll<HTMLElement>(".setting-row")].find(el => el.textContent?.includes("Duplicate") && !!el.textContent.includes(t("largeThreads.archived")) === archive);
  const click = (el: HTMLElement) => act(() => { el.focus(); el.click(); });
  const paint = () => act(() => render(<OverlayHost><LargeThreadsView model={model} review={review} onBack={() => {}} instance="i1" epoch="epoch" current={() => true} blocked={false} exporter={async () => "failed"} /></OverlayHost>, host));
  try {
    await review.refresh();
    review.select("one", true); await review.measure(false); review.select("one", false);
    review.select("two", true);
    paint();
    click(button("largeThreads.selected")!);
    const stop = button("largeThreads.stop")!;
    expect(document.activeElement).toBe(stop);
    expect(row(true)?.textContent).toContain(t("largeThreads.rowMeasuring"));
    expect(row(false)?.textContent).not.toContain(t("largeThreads.rowMeasuring"));
    click(stop);
    const progress = host.querySelector('[role="status"][tabindex="-1"]');
    expect(document.activeElement).toBe(progress);
    if (disposition === "disappears") act(() => review.remove("two"));
    if (disposition === "elsewhere") button("largeThreads.backStorage")!.focus();
    heldSize.publish({ ok: true, value: size }); await heldSize.receipt;
    paint();
    expect(document.activeElement).toBe(button(disposition === "return" ? "largeThreads.selected" : disposition === "disappears" ? "largeThreads.all" : "largeThreads.backStorage"));
  } finally { act(() => render(null, host)); host.remove(); review.retire(); model.dispose(); }
});

it("opens the exact Conversation Trim sheet and separates export settlement from independent Delete", async () => {
  const { model } = await fixtureModel({ desktop: true, operationEpoch: "epoch" });
  const host = document.body.appendChild(document.createElement("div"));
  const t = model.t.peek();
  const activeSurface = signal<"list" | "conversation">("list");
  const threadList = vi.fn<Operations["threadList"]>(async () => ({ ok: true, value: { items: rows, next_cursor: "later" } }));
  const threadSize = vi.fn<Operations["threadSize"]>(() => ({ promise: Promise.resolve({ ok: true, value: size }), stop: () => undefined }));
  const hint = signal(0);
  const review = new LargeThreadReview({ threadList, threadSize }, hint, "i1", "epoch", () => true);
  const exportReceipt = signal<Awaited<ReturnType<typeof exportThread>>>("handedOff");
  const exporter = vi.fn<typeof exportThread>(async () => exportReceipt.peek());
  const exportSettlement = vi.spyOn(ThreadExportReview.prototype, "start");
  const create = vi.spyOn(model.storageConsult, "create").mockResolvedValue({ kind: "not_started" });
  const preview = vi.spyOn(model.ops, "previewThreadTrim").mockImplementation(async id => ({ ok: true, value: {
    threadId: id, sourceIds: [id === "two" ? "exact-original-two" : "wrong-original"], marker: "reviewed", timeSpan: null,
    logicalBytes: 12, summaries: 1, spills: 0, protectedSources: 0, sharedSummaries: 0, sharedSpills: 0, spillRetrievalLost: false,
  } }));
  const deletePreview = vi.spyOn(model.ops, "threadDeleteSetPreview").mockResolvedValue({ ok: false, error: { kind: "owner", code: "thread_not_found", message: "Exact target missing" } });
  const deleteSet = vi.spyOn(model.ops, "threadDeleteSet");
  const clipboard = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  const header = { t: model.t, selectedRow: signal(undefined), data: model.data,
    details: computed(() => ({ thread_id: model.route.value.threadId ?? "", title: "Duplicate", cwd: "/project", connection: "provider", model: "model", shells_count: 0 })) };
  const button = (key: Parameters<typeof t>[0], root: ParentNode = host) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === t(key))!;
  const click = (el: HTMLElement) => act(() => { el.focus(); el.click(); });
  const archiveRow = () => [...host.querySelectorAll<HTMLElement>(".setting-row")].find(el => el.textContent?.includes("Duplicate") && el.textContent.includes(t("largeThreads.archived")));
  const inspectArchived = () => click(archiveRow()!.querySelector("button")!);
  const action = (key: Parameters<typeof t>[0]) => [...host.querySelectorAll<HTMLElement>(".setting-row")].find(el => el.textContent?.startsWith(t(key)))!.querySelector("button")!;
  const dialog = () => document.querySelector<HTMLDialogElement>("dialog[open]")!;
  const Surface = () => activeSurface.value === "list"
    ? <LargeThreadsView model={model} review={review} onBack={() => {}} instance="i1" epoch="epoch" current={() => true} blocked={false} exporter={exporter} />
    : <ThreadHeader model={header} trimModel={model} actions={model.threadActions.peek()} fallback={() => null} settings={false}
      onSettings={() => {}} onList={() => {}} listButtonRef={null} onDelete={() => {}} onEditTags={() => {}} onMove={() => {}} />;
  const paint = () => act(() => render(<OverlayHost><Surface /></OverlayHost>, host));
  try {
    await review.refresh(); review.select("one", true); await review.measure(false); hint.value++;
    paint();
    act(() => { button("storage.cleanupConsult").form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(create).toHaveBeenCalledOnce();
    const draft = create.mock.calls[0]![0];
    expect(draft).toContain(`one: ${t("largeThreads.consultMeasured", { total: 19, history: 12, time: size.measuredAt })}`);
    expect(draft).toContain(`two: ${t("largeThreads.unmeasured")}`);
    expect(draft).toContain(t("largeThreads.stale"));
    expect(draft).toContain(t("largeThreads.consultMore"));
    expect(threadList).toHaveBeenCalledOnce(); expect(threadSize).toHaveBeenCalledOnce();
    inspectArchived(); click(action("thread.trim"));
    act(() => { activeSurface.value = "conversation"; });
    await preview.mock.results[0]!.value; paint();
    expect(preview.mock.calls[0]?.slice(0, 2)).toEqual(["two", "i1"]);
    expect(dialog().hasAttribute("open")).toBe(true);
    const copy = button("thread.trimCopy", dialog());
    expect(copy).toBeDefined();
    click(copy);
    expect(clipboard).toHaveBeenCalledWith("exact-original-two");
    act(() => { activeSurface.value = "list"; });
    inspectArchived(); click(action("largeThreads.exportDelete"));
    click(button("thread.trimExport", dialog())); await exportSettlement.mock.results[0]!.value; paint();
    expect(dialog().textContent).toContain(t("thread.trimExport.handedOff"));
    exportReceipt.value = "saved";
    click(button("thread.trimExport", dialog())); await exportSettlement.mock.results[1]!.value; paint();
    expect(dialog().textContent).toContain(t("thread.trimExport.saved"));
    expect(deletePreview).not.toHaveBeenCalled(); expect(deleteSet).not.toHaveBeenCalled();
    click(button("largeThreads.reviewDelete", dialog()));
    await deletePreview.mock.results[0]!.value; paint();
    expect(deletePreview).toHaveBeenCalledWith(["two"]);
    expect(deleteSet).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Exact target missing");
    expect(archiveRow()).toBeUndefined();
  } finally { exportSettlement.mockRestore(); clipboard.mockRestore(); act(() => render(null, host)); host.remove(); review.retire(); model.dispose(); }
});

it("keeps an Archive row on generic refusal and retires it on exact owner absence", async () => {
  const { model } = await fixtureModel({ desktop: true, operationEpoch: "epoch" });
  const host = document.body.appendChild(document.createElement("div"));
  const t = model.t.peek();
  const review = new LargeThreadReview({ threadList: async () => ({ ok: true, value: { items: [summary("exact")] } }),
    threadSize: () => { throw new Error("archive must not measure"); } }, signal(0), "i1", "epoch", () => true);
  const operations = vi.spyOn(model.ops, "threadArchive")
    .mockResolvedValueOnce({ ok: false, error: { kind: "owner", code: "io_failed", message: "Fixture storage refused" } })
    .mockResolvedValueOnce({ ok: false, error: { kind: "owner", code: "thread_not_found", message: "Fixture target gone" } });
  const archive = vi.spyOn(model, "archive");
  const button = (where: ParentNode, label: string) => [...where.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label)!;
  const paint = () => act(() => render(<OverlayHost><LargeThreadsView model={model} review={review} onBack={() => {}} instance="i1" epoch="epoch" current={() => true} blocked={false} exporter={async () => "failed"} /></OverlayHost>, host));
  const click = (el: HTMLElement) => act(() => { el.focus(); el.click(); });
  try {
    await review.refresh(); paint();
    click(button(host, t("largeThreads.review")));
    const confirmArchive = () => {
      const archiveRow = [...host.querySelectorAll<HTMLElement>(".setting-row")].find(row => row.textContent?.startsWith(t("action.archive")))!;
      click(button(archiveRow, t("largeThreads.review")));
      click(button(document.querySelector("dialog[open]")!, t("action.archive")));
    };
    confirmArchive(); await archive.mock.results[0]!.value; paint();
    expect(review.rows.value.has("exact")).toBe(true);
    expect(model.actionError.value?.text).toContain("Fixture storage refused");
    confirmArchive(); await archive.mock.results[1]!.value; paint();
    expect(review.rows.value.has("exact")).toBe(false);
    expect(model.actionError.value?.text).toContain("Fixture target gone");
    expect(operations.mock.calls.map(([ids, , , dispatch]) => [ids, dispatch?.selectedInstance])).toEqual([[["exact"], "i1"], [["exact"], "i1"]]);
  } finally { act(() => render(null, host)); host.remove(); review.retire(); model.dispose(); }
});

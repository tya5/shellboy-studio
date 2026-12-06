// @vitest-environment happy-dom
import { signal } from "@preact/signals-core";
import "@preact/signals";

import { summary } from "../../../data/test/harness";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { render } from "../../../test/mounted-render";
import { LargeThreads, LargeThreadsView, type LargeThreadsSnapshot, type LargeThreadsViewProps } from "../screens/LargeThreads";
import { LargeThreadReview } from "../../../ui-core/src/large-threads";
import { ThreadTrimReview } from "../../../ui-core/src/thread-trim";
import type { Operations } from "../../../data/src";
import { ThreadTrimSheet } from "../screens/ThreadTrim";
import * as focus from "../system/focus";
import { OverlayHost } from "../system/components/OverlayHost";

const t = translator("en");
const two = { thread_id: "two", title: "Duplicate", archived: true };
const one = { thread_id: "one", title: "Duplicate", archived: false };
const size = { total: 19, history: 12, measuredAt: "2026-12-06T12:00:00Z" };
const click = (el: HTMLElement) => act(() => { el.focus(); el.click(); });
const button = (root: ParentNode, key: Parameters<typeof t>[0]) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === t(key))!;
const dialog = () => document.querySelector<HTMLDialogElement>("dialog[open]")!;

function fixture(host: HTMLElement) {
  const snapshot = signal<LargeThreadsSnapshot>({ rows: new Map([["one", one], ["two", two]]), sizes: new Map([["two", size]]),
    selected: new Set(["two"]), unreadable: new Set(), loading: false, complete: false, stale: false,
    pending: undefined, error: undefined, listError: undefined, cursor: undefined });
  const exportState = signal<LargeThreadsViewProps["exportState"]>();
  const update = (patch: Partial<LargeThreadsSnapshot>) => { snapshot.value = { ...snapshot.peek(), ...patch }; };
  const actions = { measure: vi.fn<LargeThreadsViewProps["commands"]["measure"]>(), stop: vi.fn(), select: vi.fn(), refresh: vi.fn(), more: vi.fn(),
    trim: vi.fn<LargeThreadsViewProps["commands"]["trim"]>(), archive: vi.fn(), export: vi.fn(), retire: vi.fn(() => { exportState.value = undefined; }),
    startDelete: vi.fn(() => true), consult: vi.fn(async () => undefined) };
  const scope = {};
  const paint = () => act(() => render(<OverlayHost><LargeThreadsView t={t} snapshot={snapshot.value} onBack={() => {}} blocked={false} canConsult consultScope={scope}
      commands={actions} exportState={exportState.value} renderDelete={(row, close) => <div role="region" aria-label="Delete review"><button onClick={close}>{row.thread_id}</button></div>} /></OverlayHost>, host));
  const archivedRow = () => [...host.querySelectorAll<HTMLElement>(".setting-row")].find(el => el.textContent?.includes("Duplicate") && el.textContent.includes(t("largeThreads.archived")));
  const rowAction = (key: Parameters<typeof t>[0]) => [...host.querySelectorAll<HTMLElement>(".setting-row")].find(el => el.textContent?.startsWith(t(key)))!.querySelector("button")!;
  return { snapshot, update, exportState, actions, paint, archivedRow, rowAction };
}

it.each(["return", "disappears", "elsewhere"] as const)("hands focus back appropriately when the initiating control %s", disposition => {
  const host = document.body.appendChild(document.createElement("div"));
  const view = fixture(host);
  try {
    view.paint();
    expect(view.archivedRow()?.textContent).toContain("19 B");
    click(button(host, "largeThreads.selected"));
    expect(view.actions.measure).toHaveBeenCalledWith(false);
    act(() => view.update({ pending: { threadId: "two", name: "Duplicate" } }));
    view.paint();
    const stop = button(host, "largeThreads.stop");
    expect(document.activeElement).toBe(stop);
    expect(view.archivedRow()?.textContent).toContain(t("largeThreads.rowMeasuring"));
    expect([...host.querySelectorAll(".setting-row")].filter(el => el.textContent?.includes(t("largeThreads.rowMeasuring")))).toEqual([view.archivedRow()]);
    click(stop);
    expect(view.actions.stop).toHaveBeenCalledOnce();
    act(() => view.update({ pending: { threadId: "two", name: "Duplicate", stopping: true } }));
    view.paint();
    expect(document.activeElement).toBe(host.querySelector('[role="status"][tabindex="-1"]'));
    if (disposition === "disappears") act(() => view.update({ rows: new Map([["one", one]]), selected: new Set() }));
    if (disposition === "elsewhere") button(host, "largeThreads.backStorage").focus();
    act(() => view.update({ pending: undefined }));
    view.paint();
    expect(document.activeElement).toBe(button(host, disposition === "return" ? "largeThreads.selected" : disposition === "disappears" ? "largeThreads.all" : "largeThreads.backStorage"));
  } finally { act(() => render(null, host)); host.remove(); }
});

it("separates export receipts and opens an independent Delete review", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const view = fixture(host);
  try {
    view.paint();
    click(view.archivedRow()!.querySelector("button")!); click(view.rowAction("largeThreads.exportDelete"));
    click(button(dialog(), "thread.trimExport"));
    expect(view.actions.export).toHaveBeenCalledWith("two");
    act(() => { view.exportState.value = "handedOff"; }); view.paint();
    expect(dialog().textContent).toContain(t("thread.trimExport.handedOff"));
    expect(view.actions.startDelete).not.toHaveBeenCalled();
    act(() => { view.exportState.value = "saved"; }); view.paint();
    expect(dialog().textContent).toContain(t("thread.trimExport.saved"));
    click(button(dialog(), "largeThreads.reviewDelete"));
    expect(view.actions.startDelete).toHaveBeenCalledWith(two);
    expect(host.querySelector('[aria-label="Delete review"]')?.textContent).toBe("two");
  } finally { act(() => render(null, host)); host.remove(); }
});

it.each(["sheet", "detail", "elsewhere with sheet", "elsewhere without sheet"] as const)("preserves the committed focus disposition for %s", async origin => {
  const host = document.body.appendChild(document.createElement("div"));
  const outside = document.body.appendChild(document.createElement("button"));
  const controller = new AbortController();
  const returnAfterCommit = vi.spyOn(focus, "returnFocusAfterCommit");
  const view = fixture(host);
  try {
    view.paint();
    click(view.archivedRow()!.querySelector("button")!);
    if (origin === "sheet" || origin === "elsewhere with sheet") click(view.rowAction("largeThreads.exportDelete"));
    const keepOutside = origin.startsWith("elsewhere");
    const focused = keepOutside ? outside : origin === "sheet" ? button(dialog(), "thread.trimExport") : button(host, "largeThreads.backList");
    focused.focus();
    expect(document.activeElement).toBe(focused);
    const handedOff = keepOutside ? undefined : new Promise<void>(resolve => host.addEventListener("focusin", event => {
      if (event.target === button(host, "largeThreads.backStorage")) resolve();
    }, { signal: controller.signal }));
    view.update({ rows: new Map([["one", one]]) });
    view.paint();
    expect(dialog()).toBeNull();
    expect(button(host, "largeThreads.backList")).toBeUndefined();
    if (keepOutside) {
      // Both owners have committed their retirement without requesting any deferred focus move.
      expect(returnAfterCommit).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(outside);
    } else {
      await handedOff;
      expect(returnAfterCommit).toHaveBeenCalled();
      expect(document.activeElement).toBe(button(host, "largeThreads.backStorage"));
    }
  } finally { returnAfterCommit.mockRestore(); controller.abort(); act(() => render(null, host)); outside.remove(); host.remove(); }
});

it("Consult does not request facts in the mounted projection", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const view = fixture(host);
  try {
    view.paint();
    act(() => { button(host, "storage.cleanupConsult").form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(view.actions.consult).toHaveBeenCalledWith("");
    for (const command of [view.actions.measure, view.actions.more, view.actions.refresh]) expect(command).not.toHaveBeenCalled();
  } finally { act(() => render(null, host)); host.remove(); }
});

function rowsOf(host: HTMLElement) {
  return [...host.querySelectorAll<HTMLElement>(".setting-row")];
}
const archivedRow = (host: HTMLElement) => rowsOf(host).find(row => row.textContent?.includes("Duplicate") && row.textContent.includes(t("largeThreads.archived")))!;
const rowAction = (host: HTMLElement, key: Parameters<typeof t>[0]) => rowsOf(host).find(row => row.textContent?.startsWith(t(key)))!.querySelector("button")!;

it("projects typed Archive refusals through the real action owner and Large Threads binding", async () => {
  const { model, t: transport } = await fixtureModel({ desktop: true, operationEpoch: "epoch", route: "analytics", section: "storage" });
  const host = document.body.appendChild(document.createElement("div"));
  const callCount = transport.calls().length;
  const list = vi.spyOn(model.ops, "threadList").mockResolvedValue({ ok: true, value: { items: [
    summary("one", { title: "Duplicate" }), summary("two", { title: "Duplicate", archived_at: size.measuredAt }),
  ] } });
  const refresh = vi.spyOn(LargeThreadReview.prototype, "refresh");
  const archive = vi.spyOn(model, "archive");
  const receipt = vi.spyOn(model.ops, "threadArchive");
  const Binding = () => <><LargeThreads model={model} onBack={() => {}} />{model.actionError.value && <output>{model.actionError.value.text}</output>}</>;
  const paint = () => act(() => render(<OverlayHost><Binding /></OverlayHost>, host));
  try {
    paint();
    await refresh.mock.results[0]!.value;
    paint();
    click(button(rowsOf(host).find(row => row.textContent?.includes("Duplicate") && row !== archivedRow(host))!, "largeThreads.review"));
    for (const [code, message] of [["io_failed", "Fixture storage refused"], ["thread_not_found", "Fixture target gone"]] as const) {
      receipt.mockResolvedValueOnce({ ok: false, error: { kind: "owner", code, message } });
      click(rowAction(host, "action.archive"));
      click(button(dialog(), "action.archive"));
      // The binding attached its disposition handler before the test awaits the owner's result.
      await expect(archive.mock.results.at(-1)!.value).resolves.toBe(code === "thread_not_found" ? "missing" : undefined);
      paint();
      expect(host.querySelector("output")?.textContent).toContain(message);
      if (code === "io_failed") expect(button(host, "largeThreads.backList")).toBeDefined();
      else expect(rowsOf(host)).toEqual([archivedRow(host)]);
    }
    expect(receipt.mock.calls.map(([ids, , , dispatch]) => [ids, dispatch?.selectedInstance])).toEqual([[["one"], "i1"], [["one"], "i1"]]);
    expect(transport.calls()).toHaveLength(callCount);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); list.mockRestore(); refresh.mockRestore(); archive.mockRestore(); receipt.mockRestore(); }
});

it("copies the exact original IDs from the real Trim owner's typed preview", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const clipboard = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  const previewThreadTrim = vi.fn<Operations["previewThreadTrim"]>().mockResolvedValue({ ok: true, value: {
    threadId: "two", marker: "f".repeat(64), sourceIds: ["exact-original-two"], logicalBytes: 12, protectedSources: 0,
    timeSpan: { first: size.measuredAt, last: size.measuredAt }, summaries: 1, spills: 0,
    sharedSummaries: 0, sharedSpills: 0, spillRetrievalLost: false,
  } });
  const review = new ThreadTrimReview({ previewThreadTrim, confirmThreadTrim: vi.fn(), askThread: vi.fn() }, "i1", "two", () => true, () => () => {});
  const paint = () => act(() => render(<OverlayHost><ThreadTrimSheet t={t} state={review.view.value} exportView={review.exportView}
    confirmation={review.confirmation} extracting={false} onClose={() => {}} getReturnFocusTarget={() => null}
    onConfirm={() => {}} onExport={() => {}} onPreview={() => {}} /></OverlayHost>, host));
  try {
    paint();
    expect(button(dialog(), "thread.trimCopy")).toBeUndefined();
    await review.preview();
    paint();
    expect(previewThreadTrim).toHaveBeenCalledExactlyOnceWith("two", "i1", expect.anything());
    click(button(dialog(), "thread.trimCopy"));
    expect(clipboard).toHaveBeenCalledExactlyOnceWith("exact-original-two");
  } finally { act(() => render(null, host)); review.retire(); clipboard.mockRestore(); host.remove(); }
});

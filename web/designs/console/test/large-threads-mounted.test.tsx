// @vitest-environment happy-dom
import { signal } from "@preact/signals-core";
import "@preact/signals";

import { summary } from "../../../data/test/harness";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { render } from "../../../test/mounted-render";
import { LargeThreadsView, type LargeThreadsSnapshot, type LargeThreadsViewProps } from "../screens/LargeThreads";
import { LargeThreadReview } from "../../../ui-core/src/large-threads";
import type { ArchiveResult, Operations, Outcome, ThreadTrimPreview } from "../../../data/src";
import { ThreadTrimSheet } from "../screens/ThreadTrim";
import { ThreadDeleteDialog } from "../system/components/ThreadDeleteDialog";
import { OverlayHost } from "../system/components/OverlayHost";

const t = translator("en");
const two = { thread_id: "two", title: "Duplicate", archived: true };
const one = { thread_id: "one", title: "Duplicate", archived: false };
const size = { total: 19, history: 12, measuredAt: "2026-12-06T12:00:00Z" };
const click = (el: HTMLElement) => act(() => { el.focus(); el.click(); });
const button = (root: ParentNode, key: Parameters<typeof t>[0]) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === t(key))!;
const dialog = () => document.querySelector<HTMLDialogElement>("dialog[open]")!;

function fixture(host: HTMLElement, options: { commands?: Partial<LargeThreadsViewProps["commands"]>; renderDelete?: LargeThreadsViewProps["renderDelete"]; snapshot?: () => LargeThreadsSnapshot } = {}) {
  const snapshot = signal<LargeThreadsSnapshot>({ rows: new Map([["one", one], ["two", two]]), sizes: new Map([["two", size]]),
    selected: new Set(["two"]), unreadable: new Set(), loading: false, complete: false, stale: false,
    pending: undefined, error: undefined, listError: undefined, cursor: undefined });
  const exportState = signal<LargeThreadsViewProps["exportState"]>();
  const update = (patch: Partial<LargeThreadsSnapshot>) => { snapshot.value = { ...snapshot.peek(), ...patch }; };
  const noop = () => {};
  const actions: LargeThreadsViewProps["commands"] = { measure: noop, stop: noop, select: noop, refresh: noop, more: noop,
    trim: noop, archive: noop, export: noop, retire: () => { exportState.value = undefined; },
    startDelete: () => false, consult: async () => undefined, ...options.commands };
  const scope = {};
  const view = () => <LargeThreadsView t={t} snapshot={options.snapshot?.() ?? snapshot.value} onBack={noop} blocked={false} canConsult consultScope={scope}
    commands={actions} exportState={exportState.value} renderDelete={options.renderDelete ?? (() => null)} />;
  const paint = () => act(() => render(<OverlayHost>{view()}</OverlayHost>, host));
  const archivedRow = () => [...host.querySelectorAll<HTMLElement>(".setting-row")].find(el => el.textContent?.includes("Duplicate") && el.textContent.includes(t("largeThreads.archived")));
  const rowAction = (key: Parameters<typeof t>[0]) => [...host.querySelectorAll<HTMLElement>(".setting-row")].find(el => el.textContent?.startsWith(t(key)))!.querySelector("button")!;
  return { snapshot, update, exportState, paint, archivedRow, rowAction, view };
}

it.each(["return", "disappears", "elsewhere"] as const)("hands focus back appropriately when the initiating control %s", disposition => {
  const host = document.body.appendChild(document.createElement("div"));
  const view = fixture(host);
  try {
    view.paint();
    expect(view.archivedRow()?.textContent).toContain("19 B");
    click(button(host, "largeThreads.selected"));
    act(() => view.update({ pending: { threadId: "two", name: "Duplicate" } }));
    view.paint();
    const stop = button(host, "largeThreads.stop");
    expect(document.activeElement).toBe(stop);
    expect(view.archivedRow()?.textContent).toContain(t("largeThreads.rowMeasuring"));
    expect([...host.querySelectorAll(".setting-row")].filter(el => el.textContent?.includes(t("largeThreads.rowMeasuring")))).toEqual([view.archivedRow()]);
    click(stop);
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

it("separates export receipts and opens an independent Delete review", async () => {
  const { model } = await fixtureModel({ desktop: true, operationEpoch: "epoch" });
  const actions = model.threadActions.value;
  const host = document.body.appendChild(document.createElement("div"));
  const view = fixture(host, { commands: { startDelete: row => {
    if (!actions.startSelection()) return false;
    const session = actions.selection.peek().session;
    actions.toggleSelectedThread(session, row.thread_id, row.title, row.archived);
    actions.reviewSelectedDelete(session, true);
    return true;
  } }, renderDelete: (row, close, returnFocus) => <ThreadDeleteDialog model={model} actions={actions}
    target={{ threadIds: [row.thread_id], session: actions.selection.value.session, titleOf: () => row.title }}
    getReturnFocusTarget={returnFocus} onClose={close} /> });
  try {
    view.paint();
    click(view.archivedRow()!.querySelector("button")!); click(view.rowAction("largeThreads.exportDelete"));
    click(button(dialog(), "thread.trimExport"));
    expect(button(dialog(), "largeThreads.reviewDelete")).toBeUndefined();
    act(() => { view.exportState.value = "handedOff"; }); view.paint();
    expect(dialog().textContent).toContain(t("thread.trimExport.handedOff"));
    expect(dialog().getAttribute("role")).not.toBe("alertdialog");
    act(() => { view.exportState.value = "saved"; }); view.paint();
    expect(dialog().textContent).toContain(t("thread.trimExport.saved"));
    click(button(dialog(), "largeThreads.reviewDelete"));
    expect(dialog().textContent).toContain(t("thread.deletePreview"));
    expect(dialog().getAttribute("role")).toBe("alertdialog");
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); }
});

it.each(["sheet", "detail", "elsewhere with sheet", "elsewhere without sheet"] as const)("preserves the committed focus disposition for %s", async origin => {
  const host = document.body.appendChild(document.createElement("div"));
  const outside = document.body.appendChild(document.createElement("button"));
  const controller = new AbortController();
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
      expect(document.activeElement).toBe(outside);
    } else {
      await handedOff;
      expect(document.activeElement).toBe(button(host, "largeThreads.backStorage"));
    }
  } finally { controller.abort(); act(() => render(null, host)); outside.remove(); host.remove(); }
});

it("submits the Storage Consult goal without requesting facts", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const consult = vi.fn<LargeThreadsViewProps["commands"]["consult"]>(async () => undefined);
  const measure = vi.fn(), more = vi.fn(), refresh = vi.fn();
  try {
    fixture(host, { commands: { consult, measure, more, refresh } }).paint();
    const form = button(host, "storage.cleanupConsult").form!;
    const input = form.querySelector("input")!;
    act(() => { input.value = "Find safe candidates"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(consult).toHaveBeenCalledExactlyOnceWith("Find safe candidates");
    for (const read of [measure, more, refresh]) expect(read).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  } finally { act(() => render(null, host)); host.remove(); }
});

it("renders the snapshot owner's Archive settlements even when an overlapping page arrives later", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const items = [summary("one", { title: "Duplicate" }), summary("two", { title: "Duplicate", archived_at: size.measuredAt })];
  type Page = Awaited<ReturnType<Operations["threadList"]>>;
  let publish!: (page: Page) => void;
  const held = new Promise<Page>(resolve => { publish = resolve; });
  const threadList = vi.fn<Operations["threadList"]>().mockResolvedValueOnce({ ok: true, value: { items, next_cursor: "next" } }).mockReturnValueOnce(held);
  const review = new LargeThreadReview({ threadList, threadSize: () => ({ promise: Promise.resolve({ ok: true, value: size }), stop: () => undefined }) },
    signal(0), "i1", "epoch", () => true);
  let settle: Outcome<ArchiveResult>;
  const view = fixture(host, { snapshot: () => review.snapshot, commands: { archive: id => review.settleArchive(id, settle) } });
  try {
    await review.refresh();
    review.select("one", true);
    await review.measure(false);
    const more = review.more();
    view.paint();
    click([...host.querySelectorAll<HTMLElement>(".setting-row")].find(row => row !== view.archivedRow())!.querySelector("button")!);
    for (const [code, message] of [["io_failed", "Fixture storage refused"], ["thread_not_found", "Fixture target gone"]] as const) {
      settle = { ok: false, error: { kind: "owner", code, message } };
      click(view.rowAction("action.archive"));
      click(button(dialog(), "action.archive"));
      view.paint();
      expect(host.querySelector('[role="alert"]')?.textContent).toContain(message);
      if (code === "io_failed") {
        expect(button(host, "largeThreads.backList")).toBeDefined();
        expect(review.snapshot.selected.has("one")).toBe(true);
        expect(review.snapshot.sizes.has("one")).toBe(true);
      } else {
        expect(review.snapshot.selected.has("one")).toBe(false);
        expect(review.snapshot.sizes.has("one")).toBe(false);
        expect([...host.querySelectorAll(".setting-row")]).toEqual([view.archivedRow()]);
      }
    }
    publish({ ok: true, value: { items } });
    await more;
    view.paint();
    expect([...host.querySelectorAll(".setting-row")]).toEqual([view.archivedRow()]);
  } finally { act(() => render(null, host)); review.retire(); host.remove(); }
});

it("routes Review then Trim for the selected duplicate to the qualified Conversation handoff", async () => {
  const { model } = await fixtureModel({ desktop: true, operationEpoch: "epoch", route: "analytics", section: "storage" });
  const host = document.body.appendChild(document.createElement("div"));
  const view = fixture(host, { commands: { trim: id => model.openThreadTrim(id, "i1", "epoch") } });
  try {
    view.paint();
    click(view.archivedRow()!.querySelector("button")!);
    click(view.rowAction("thread.trim"));
    expect(model.route.value).toEqual({ view: "conversation", threadId: "two" });
    expect(model.pendingTrimReview.value).toEqual({ threadId: "two", instance: "i1", epoch: "epoch" });
  } finally { act(() => render(null, host)); model.dispose(); host.remove(); }
});

it("copies the exact original IDs from the Conversation sheet's typed ready publication", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const clipboard = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  const port = navigator.clipboard;
  const original = Object.getOwnPropertyDescriptor(port, "writeText");
  Object.defineProperty(port, "writeText", { configurable: true, value: clipboard });
  const preview: ThreadTrimPreview = {
    threadId: "two", marker: "f".repeat(64), sourceIds: ["exact-original-two"], logicalBytes: 12, protectedSources: 0,
    timeSpan: { first: size.measuredAt, last: size.measuredAt }, summaries: 1, spills: 0,
    sharedSummaries: 0, sharedSpills: 0, spillRetrievalLost: false,
  };
  try {
    act(() => render(<OverlayHost><ThreadTrimSheet t={t} state={{ kind: "ready", preview }} exportView={{ available: true }}
      confirmation={{ kind: "ready", preview }} extracting={false} onClose={() => {}} getReturnFocusTarget={() => null}
      onConfirm={() => {}} onExport={() => {}} onPreview={() => {}} /></OverlayHost>, host));
    click(button(dialog(), "thread.trimCopy"));
    expect(clipboard).toHaveBeenCalledExactlyOnceWith("exact-original-two");
  } finally {
    act(() => render(null, host)); host.remove();
    if (original) Object.defineProperty(port, "writeText", original);
    else Reflect.deleteProperty(port, "writeText");
  }
});

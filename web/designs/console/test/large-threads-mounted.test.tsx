// @vitest-environment happy-dom
import { signal } from "@preact/signals-core";
import "@preact/signals";

import { respondAsOwner, summary } from "../../../data/test/harness";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { render } from "../../../test/mounted-render";
import { LargeThreads, LargeThreadsView, type LargeThreadsSnapshot, type LargeThreadsViewProps } from "../screens/LargeThreads";
import { ThreadHeader } from "../screens/ThreadHeader";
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

it.each(["sheet", "detail", "elsewhere"] as const)("returns from a removed detail without stealing focus from %s", async origin => {
  const host = document.body.appendChild(document.createElement("div"));
  const outside = document.body.appendChild(document.createElement("button"));
  const controller = new AbortController();
  const view = fixture(host);
  try {
    view.paint();
    click(view.archivedRow()!.querySelector("button")!);
    if (origin !== "detail") click(view.rowAction("largeThreads.exportDelete"));
    const focused = origin === "sheet" ? button(dialog(), "thread.trimExport") : origin === "detail" ? button(host, "largeThreads.backList") : outside;
    focused.focus();
    expect(document.activeElement).toBe(focused);
    const sheet = dialog();
    const remove = () => { view.update({ rows: new Map([["one", one]]) }); view.paint(); };
    const settled = origin === "elsewhere"
      ? new Promise<void>(resolve => sheet.addEventListener("close", () => resolve(), { once: true, signal: controller.signal }))
      : new Promise<void>(resolve => host.addEventListener("focusin", event => {
        if (event.target === button(host, "largeThreads.backStorage")) resolve();
      }, { signal: controller.signal }));
    remove();
    await settled;
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(origin === "elsewhere" ? outside : button(host, "largeThreads.backStorage"));
  } finally { controller.abort(); act(() => render(null, host)); outside.remove(); host.remove(); }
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

// Resolve on the named visible publication, not on an arbitrary render or tick.
function observePublication<T>(root: HTMLElement, read: () => T | undefined, publish: () => void, cleanup: (stop: () => void) => void): Promise<T> {
  return new Promise(resolve => {
    const observer = new MutationObserver(check);
    cleanup(() => observer.disconnect());
    function check() {
      const value = read();
      if (value === undefined) return;
      observer.disconnect();
      resolve(value);
    }
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    publish();
    check();
  });
}

function rowsOf(host: HTMLElement) {
  return [...host.querySelectorAll<HTMLElement>(".setting-row")];
}
const archivedRow = (host: HTMLElement) => rowsOf(host).find(row => row.textContent?.includes("Duplicate") && row.textContent.includes(t("largeThreads.archived")))!;
const rowAction = (host: HTMLElement, key: Parameters<typeof t>[0]) => rowsOf(host).find(row => row.textContent?.startsWith(t(key)))!.querySelector("button")!;

it("consumes generic and exact Archive refusals from the real action owner through the binding", async ({ onTestFinished }) => {
  const { model, t: transport } = await fixtureModel({ desktop: true, operationEpoch: "epoch" });
  const host = document.body.appendChild(document.createElement("div"));
  const Binding = () => <><LargeThreads model={model} onBack={() => {}} />{model.actionError.value && <output>{model.actionError.value.text}</output>}</>;
  const paint = () => act(() => render(<OverlayHost><Binding /></OverlayHost>, host));
  try {
    const list = transport.request("thread.list", call => call.selected_instance === "i1");
    paint();
    const call = await list;
    await observePublication(host, () => archivedRow(host), () => transport.ok(call.id, {
      items: [summary("one", { title: "Duplicate" }), summary("two", { title: "Duplicate", archived_at: size.measuredAt })],
    }), onTestFinished);
    click(button(rowsOf(host).find(row => row.textContent?.includes("Duplicate") && row !== archivedRow(host))!, "largeThreads.review"));
    async function archive(code: string, message: string) {
      const sent = transport.request("thread.archive", call => call.selected_instance === "i1");
      click(rowAction(host, "action.archive")); click(button(dialog(), "action.archive"));
      const call = await sent;
      expect(call.args).toEqual({ thread_ids: ["one"] });
      await observePublication(host, () => {
        const reason = host.querySelector("output")?.textContent?.includes(message);
        const detail = button(host, "largeThreads.backList");
        if (reason && (code === "thread_not_found" ? !detail && archivedRow(host) : detail)) return true;
      }, () => transport.ownerError(call.id, code, message), onTestFinished);
    }
    await archive("io_failed", "Fixture storage refused");
    expect(rowAction(host, "action.archive")).toBeDefined();
    await archive("thread_not_found", "Fixture target gone");
    expect(rowsOf(host)).toEqual([archivedRow(host)]);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); }
});

it("dispatches exact Trim from Large Threads and projects the real decoded receipt in Conversation", async ({ onTestFinished }) => {
  const { model, t: transport, db } = await fixtureModel({ desktop: true, operationEpoch: "epoch", route: "analytics", section: "storage" });
  respondAsOwner(transport, db);
  const host = document.body.appendChild(document.createElement("div"));
  const clipboard = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  const Binding = () => model.route.value.view !== "conversation" ? <LargeThreads model={model} onBack={() => {}} />
    : <ThreadHeader model={{ t: model.t, selectedRow: signal(undefined), data: model.data,
        details: signal({ thread_id: model.route.value.threadId!, title: "Duplicate", cwd: "/project", connection: "provider", model: "model", shells_count: 0 }) }}
      trimModel={model} actions={model.threadActions.peek()} fallback={() => null} settings={false}
      onSettings={() => {}} onList={() => {}} listButtonRef={null} onDelete={() => {}} onEditTags={() => {}} onMove={() => {}} />;
  const paint = () => act(() => render(<OverlayHost><Binding /></OverlayHost>, host));
  try {
    const list = transport.request("thread.list", call => call.selected_instance === "i1");
    paint();
    const call = await list;
    await observePublication(host, () => archivedRow(host), () => transport.ok(call.id, {
      items: [summary("one", { title: "Duplicate" }), summary("two", { title: "Duplicate", archived_at: size.measuredAt })],
    }), onTestFinished);
    click(archivedRow(host).querySelector("button")!);
    const preview = transport.request("thread.prune", () => true);
    click(rowAction(host, "thread.trim")); paint();
    const dispatched = await preview;
    expect(dispatched.selected_instance).toBe("i1");
    expect(dispatched.args).toEqual({ thread_id: "two", dry_run: true });
    const copy = await observePublication(host, () => dialog() ? button(dialog(), "thread.trimCopy") : undefined, () => transport.okRaw(dispatched.id, { thread_id: "two", dry_run: true, before_node_id: null, gc_job_id: null,
      preview_marker: "f".repeat(64), source_node_ids: ["exact-original-two"], source_nodes: 1, releasable_payload_bytes: 12,
      protected_source_nodes_kept: 0, spill_retrieval_lost: false, source_time_span: { first: size.measuredAt, last: size.measuredAt },
      replacements: { summaries: 1, spills: 0 }, shared_replacements_kept: { summaries: 0, spills: 0 } }), onTestFinished);
    click(copy);
    expect(clipboard).toHaveBeenCalledWith("exact-original-two");
    expect(transport.calls("thread.prune")).toHaveLength(1);
  } finally { clipboard.mockRestore(); act(() => render(null, host)); host.remove(); model.dispose(); }
});

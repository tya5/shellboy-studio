// @vitest-environment happy-dom
import { signal } from "@preact/signals-core";
import "@preact/signals";

import { summary } from "../../../data/test/harness";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { fixtureModel, settle } from "../../../ui-core/test/fixture";
import { render } from "../../../test/mounted-render";
import { LargeThreads, LargeThreadsView, type LargeThreadsSnapshot, type LargeThreadsViewProps } from "../screens/LargeThreads";
import type { ThreadTrimPreview } from "../../../data/src";
import { ThreadHeader } from "../screens/ThreadHeader";
import { ThreadTrimSheet } from "../screens/ThreadTrim";
import { ThreadDeleteDialog } from "../system/components/ThreadDeleteDialog";
import { createCommittedFocusReturn } from "../system/focus";
import { ConnectionStatus } from "../system/connection-status";
import { OverlayHost } from "../system/components/OverlayHost";

const t = translator("en");
const two = { thread_id: "two", title: "Duplicate", archived: true };
const one = { thread_id: "one", title: "Duplicate", archived: false };
const size = { total: 19, history: 12, measuredAt: "2026-12-06T12:00:00Z" };
const click = (el: HTMLElement) => act(() => { el.focus(); el.click(); });
const button = (root: ParentNode, key: Parameters<typeof t>[0]) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === t(key))!;
const dialog = () => document.querySelector<HTMLDialogElement>("dialog[open]")!;

function fixture(host: HTMLElement, options: { commands?: Partial<LargeThreadsViewProps["commands"]>; renderDelete?: LargeThreadsViewProps["renderDelete"] } = {}) {
  const snapshot = signal<LargeThreadsSnapshot>({ rows: new Map([["one", one], ["two", two]]), sizes: new Map([["two", size]]),
    selected: new Set(["two"]), unreadable: new Set(), loading: false, complete: false, stale: false,
    pending: undefined, error: undefined, listError: undefined, cursor: undefined, confirmed: true, loaded: true, moreBlock: undefined, readable: true });
  const exportState = signal<LargeThreadsViewProps["exportState"]>();
  const update = (patch: Partial<LargeThreadsSnapshot>) => { snapshot.value = { ...snapshot.peek(), ...patch }; };
  const noop = () => {};
  const actions: LargeThreadsViewProps["commands"] = { measure: noop, stop: noop, select: noop, refresh: noop, more: noop,
    trim: noop, archive: noop, export: noop, retire: () => { exportState.value = undefined; },
    startDelete: () => false, consult: async () => undefined, ...options.commands };
  const scope = {};
  const focusReturn = createCommittedFocusReturn();
  const view = () => <LargeThreadsView t={t} language="en" snapshot={snapshot.value} focusReturn={focusReturn} onBack={noop} blocked={false} canConsult consultScope={scope}
    commands={actions} exportState={exportState.value} renderDelete={options.renderDelete ?? (() => null)} />;
  const paint = () => act(() => render(<ConnectionStatus.Provider value="connection-status"><OverlayHost>{view()}</OverlayHost></ConnectionStatus.Provider>, host));
  const archivedRow = () => [...host.querySelectorAll<HTMLElement>('.list-row')].find(el => el.textContent?.includes("Duplicate") && el.textContent.includes(t("largeThreads.archived")));
  const rowAction = (key: Parameters<typeof t>[0]) => [...host.querySelectorAll<HTMLElement>(".list-row")].find(el => el.querySelector(".panel-list-title")?.textContent === t(key))!.querySelector("button")!;
  return { update, exportState, paint, archivedRow, rowAction, focusReturn };
}

it.each(["return", "is unavailable", "elsewhere"] as const)("hands focus back appropriately when the initiating control %s", disposition => {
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
    expect([...host.querySelectorAll('.list-row')].filter(el => el.textContent?.includes(t("largeThreads.rowMeasuring")))).toEqual([view.archivedRow()]);
    click(stop);
    act(() => view.update({ pending: { threadId: "two", name: "Duplicate", stopping: true } }));
    view.paint();
    expect(document.activeElement).toBe(host.querySelector('[role="status"][tabindex="-1"]'));
    if (disposition === "is unavailable") act(() => view.update({ rows: new Map([["one", one]]), selected: new Set() }));
    if (disposition === "elsewhere") button(host, "largeThreads.backStorage").focus();
    act(() => view.update({ pending: undefined }));
    view.paint();
    expect(document.activeElement).toBe(button(host, disposition === "return" ? "largeThreads.selected" : disposition === "is unavailable" ? "largeThreads.all" : "largeThreads.backStorage"));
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
    target={{ threadIds: [row.thread_id], session: actions.selection.value.session, titleOf: () => row.title, claimClosedFailure: () => () => { throw new Error("no closed failure"); } }}
    getReturnFocusTarget={returnFocus} onClose={close} /> });
  try {
    view.paint();
    click(view.archivedRow()!.querySelector("button")!); click(view.rowAction("largeThreads.exportDelete"));
    click(button(dialog(), "sheet.title.exportThread"));
    expect(button(dialog(), "sheet.export.toDelete")).toBeUndefined();
    act(() => { view.exportState.value = "handedOff"; }); view.paint();
    expect(dialog().textContent).toContain(t("thread.trimExport.handedOff"));
    expect(dialog().getAttribute("role")).not.toBe("alertdialog");
    act(() => { view.exportState.value = "saved"; }); view.paint();
    expect(dialog().textContent).toContain(t("thread.trimExport.saved"));
    click(button(dialog(), "sheet.export.toDelete"));
    expect(dialog().textContent).toContain(t("sheet.title.deleteThreads"));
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
    const focused = keepOutside ? outside : origin === "sheet" ? button(dialog(), "sheet.title.exportThread") : button(host, "largeThreads.backList");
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
      expect(await view.focusReturn.completion).toBe("preserved");
      expect(document.activeElement).toBe(outside);
    } else {
      await handedOff;
      expect(await view.focusReturn.completion).toBe("restored");
      expect(document.activeElement).toBe(button(host, "largeThreads.backStorage"));
    }
  } finally { controller.abort(); act(() => render(null, host)); outside.remove(); host.remove(); }
});

it.each(["native restoration", "outside before close", "outside after close"] as const)("settles sheet-only focus after %s", async scenario => {
  const host = document.body.appendChild(document.createElement("div"));
  const previouslyFocused = document.body.appendChild(document.createElement("button"));
  const outside = document.body.appendChild(document.createElement("button"));
  const view = fixture(host);
  try {
    view.paint();
    click(view.archivedRow()!.querySelector("button")!);
    const opener = view.rowAction("largeThreads.exportDelete");
    previouslyFocused.focus();
    act(() => opener.click()); // Open without focusing the trigger.
    const sheet = dialog();
    const closeControl = sheet.querySelector<HTMLButtonElement>(`button[aria-label="${t("common.close")}"]`)!;
    const close = sheet.close.bind(sheet);
    // Happy DOM does not model native dialog focus restoration.
    sheet.close = (...args) => {
      const hadSheetFocus = sheet.contains(document.activeElement);
      close(...args);
      if (hadSheetFocus) previouslyFocused.focus();
    };
    (scenario === "outside before close" ? outside : closeControl).focus();
    act(() => closeControl.click());
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(scenario === "outside before close" ? outside : previouslyFocused);
    if (scenario === "outside after close") outside.focus();
    await view.focusReturn.completion;
    expect(document.activeElement).toBe(scenario === "native restoration" ? opener : outside);
  } finally { act(() => render(null, host)); host.remove(); previouslyFocused.remove(); outside.remove(); }
});

it.each(["sheet first", "detail first"] as const)("chooses the committed list after both surfaces retire (%s)", async order => {
  const host = document.body.appendChild(document.createElement("div"));
  const surface = host.appendChild(document.createElement("section"));
  const sheetOrigin = host.appendChild(document.createElement("button"));
  const detailOrigin = surface.appendChild(document.createElement("button"));
  const opener = host.appendChild(document.createElement("button"));
  const back = host.appendChild(document.createElement("button"));
  const focusReturn = createCommittedFocusReturn();
  try {
    sheetOrigin.focus();
    const sheet = () => focusReturn.retireSheet(sheetOrigin, () => opener);
    const detail = () => focusReturn.retireDetail(detailOrigin, surface, () => back);
    if (order === "sheet first") { sheet(); detail(); } else { detail(); sheet(); }
    surface.remove();
    expect(await focusReturn.completion).toBe("restored");
    expect(document.activeElement).toBe(back);
  } finally { host.remove(); }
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

it("renders Archive refusal and exact-row retirement from typed snapshot values", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const archive = vi.fn<(id: string) => void>();
  const view = fixture(host, { commands: { archive } });
  try {
    view.paint();
    click([...host.querySelectorAll<HTMLElement>('.list-row')].find(row => row !== view.archivedRow())!.querySelector("button")!);
    expect(archive).not.toHaveBeenCalled();
    click(view.rowAction("action.archive"));
    expect(dialog()).not.toBeNull();
    expect(archive).not.toHaveBeenCalled();
    click(button(dialog(), "sheet.title.archiveThread"));
    expect(archive).toHaveBeenCalledExactlyOnceWith("one");
    view.update({ error: "Fixture storage refused" });
    view.paint();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Fixture storage refused");
    expect(button(host, "largeThreads.backList")).toBeDefined();
    view.update({ rows: new Map([["two", two]]), error: "Fixture target gone" });
    view.paint();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Fixture target gone");
    expect([...host.querySelectorAll('.list-row')]).toEqual([view.archivedRow()]);
  } finally { act(() => render(null, host)); host.remove(); }
});

it("routes Review then Trim for the selected duplicate to the qualified Conversation handoff", async () => {
  const { model } = await fixtureModel({ desktop: true, operationEpoch: "epoch", route: "analytics", section: "storage" });
  const host = document.body.appendChild(document.createElement("div"));
  const trim = vi.fn((id: string) => model.openThreadTrim(id, "i1", "epoch"));
  const view = fixture(host, { commands: { trim } });
  try {
    view.paint();
    click(view.archivedRow()!.querySelector("button")!);
    click(view.rowAction("thread.trim"));
    expect(model.route.value).toEqual({ view: "conversation", threadId: "two" });
    expect(trim).toHaveBeenCalledExactlyOnceWith("two");
  } finally { act(() => render(null, host)); model.dispose(); host.remove(); }
});

it("opens the Trim sheet when Conversation consumes the real route handoff", async () => {
  const { model } = await fixtureModel({ desktop: true, operationEpoch: "epoch", route: "analytics", section: "storage" });
  const host = document.body.appendChild(document.createElement("div"));
  const Route = () => {
    const route = model.route.value;
    return route.view === "conversation" ? <ThreadHeader
      model={{ t: model.t, lang: model.lang, data: model.data, bandFeedback: model.bandFeedback, selectedId: model.selectedId, controls: model.controls, selectedRow: signal({ summary: summary(route.threadId!, { title: "Duplicate" }), status: undefined, category: undefined, attention: undefined, awaiting: undefined, depth: 0, childCount: 0, parentTitle: undefined }) }}
      trimModel={model} actions={model.threadActions.value} fallback={() => null} settings={false} onSettings={() => {}}
      onList={() => {}} listButtonRef={null} onDelete={() => {}} onEditTags={() => {}} onMove={() => {}} /> : null;
  };
  try {
    act(() => render(<OverlayHost><Route /></OverlayHost>, host));
    expect(dialog()).toBeNull();
    act(() => model.openThreadTrim("two", "i1", "epoch"));
    expect(dialog().textContent).toContain(t("sheet.trim.effect"));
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
    act(() => render(<OverlayHost><ThreadTrimSheet thread={{ id: "thread", title: "Thread" }} t={t} state={{ kind: "ready", preview }} exportView={{ available: true }}
      confirmation={{ kind: "ready", preview }} extracting={false} onClose={() => {}} getReturnFocusTarget={() => null}
      onConfirm={() => {}} onExport={() => {}} onPreview={() => {}} /></OverlayHost>, host));
    click(dialog().querySelector<HTMLButtonElement>(`button[aria-label="${t("sheet.trim.copyAction")} ${t("sheet.trim.copyTitle")}"]`)!);
    expect(clipboard).toHaveBeenCalledExactlyOnceWith("exact-original-two");
  } finally {
    act(() => render(null, host)); host.remove();
    if (original) Object.defineProperty(port, "writeText", original);
    else Reflect.deleteProperty(port, "writeText");
  }
});

it("keeps every part of a row in its slot when the row gets its size while the list is shown (Studio issue 605)", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const view = fixture(host);
  try {
    view.paint();
    const rowOne = () => [...host.querySelectorAll<HTMLElement>(".list-row")].find(row => row !== view.archivedRow())!;
    const parts = (row: HTMLElement) => ({ row, check: row.querySelector("input[type=checkbox]"), title: row.querySelector(".panel-list-title"), value: row.querySelector(".panel-list-value"),
      action: row.querySelector("button"), slots: [...row.querySelectorAll(".panel-list-main > *")].map(el => el.className) });
    const before = parts(rowOne());
    expect(before.value?.textContent).toBe(t("largeThreads.unmeasured"));
    act(() => view.update({ sizes: new Map([["two", size], ["one", { ...size, total: 5 }]]) }));
    view.paint();
    const after = parts(rowOne());
    expect(after.value?.textContent).toBe("5 B");
    expect(after.slots).toEqual(before.slots);
    expect([after.row, after.check, after.title, after.value, after.action]).toEqual([before.row, before.check, before.title, before.value, before.action]);
    expect([after.row === before.row, after.value === before.value, after.action === before.action]).toEqual([true, true, true]);
  } finally { act(() => render(null, host)); host.remove(); }
});

it("selects a row from a press on its title, opens nothing, and names each Review by its row (Studio issue 605)", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const select = vi.fn<(id: string, checked: boolean) => void>();
  const view = fixture(host, { commands: { select } });
  try {
    view.paint();
    const rowOne = [...host.querySelectorAll<HTMLElement>(".list-row")].find(row => row !== view.archivedRow())!;
    act(() => rowOne.querySelector<HTMLElement>(".panel-list-title")!.click());
    expect(select).toHaveBeenCalledExactlyOnceWith("one", true);
    expect(dialog()).toBeNull();
    expect(host.querySelector('[data-panel-row-id="one"]')).not.toBeNull();
    const names = () => [...host.querySelectorAll<HTMLButtonElement>("[data-row-text-action] button")].map(b => b.getAttribute("aria-label"));
    expect(names()).toEqual([`${t("largeThreads.review")} Duplicate`, `${t("largeThreads.review")} Duplicate`]);
    click(view.archivedRow()!.querySelector("[data-row-text-action] button")!);
    expect(names()).toEqual([t("thread.trim"), t("largeThreads.delete"), t("largeThreads.exportDelete")].map(title => `${t("largeThreads.review")} ${title}`));
  } finally { act(() => render(null, host)); host.remove(); }
});

it("keeps a reopened Delete review unavailable while the Delete sent before Close still runs (Studio 640)", async () => {
  const marker = { thread_count: 1, ids_hash: "b".repeat(64) };
  const { model, t: wire, db } = await fixtureModel({ desktop: true, operationEpoch: "epoch", configure: db => {
    const answer = db.answer.bind(db);
    db.answer = call => call.command === "thread.delete_set_preview" ? { ok: true, result: { thread_ids: ["two"], preview_marker: marker, deletable_now: true,
      targets: [{ thread_id: "two", live_run_count: 0, stopping_run_count: 0, runs: [], runs_more: false, scheduled_execution_count: 0, scheduled_execution_ids: [], scheduled_executions_more: false }] } }
      : call.command === "thread.delete_set" ? { ok: true, result: { accepted: true } } : answer(call);
  } });
  const actions = model.threadActions.value;
  const host = document.body.appendChild(document.createElement("div"));
  const drain = () => act(async () => { await settle(wire, db); });
  // As the Large Threads binding: each Delete review is its own selection, closed when the review is dismissed.
  const view = fixture(host, { commands: {
    startDelete: row => {
      if (!actions.startSelection()) return false;
      const session = actions.selection.peek().session;
      actions.toggleSelectedThread(session, row.thread_id, row.title, row.archived);
      actions.reviewSelectedDelete(session, true);
      return true;
    },
    retire: () => { actions.closeSelection(actions.selection.peek().session); },
  }, renderDelete: (row, close, returnFocus) => <ThreadDeleteDialog model={model} actions={actions}
    target={{ threadIds: [row.thread_id], session: actions.selection.value.session, titleOf: () => row.title, claimClosedFailure: () => () => { throw new Error("no closed failure"); } }}
    getReturnFocusTarget={returnFocus} onClose={close} /> });
  const openDelete = async () => {
    click(view.rowAction("largeThreads.delete"));
    view.paint();
    await drain();
    view.paint();
    return dialog().querySelector<HTMLButtonElement>(".work-sheet-confirmation")!;
  };
  try {
    view.paint();
    click(view.archivedRow()!.querySelector("button")!);
    const first = await openDelete();
    await act(async () => { first.click(); });
    const sent = wire.calls("thread.delete_set")[0]!;
    db.answered.add(sent.id);
    await drain();
    click(dialog().querySelector<HTMLButtonElement>("[data-sheet-head] button")!);
    view.paint();
    expect(dialog()).toBeNull();
    expect(actions.selection.peek().session).toBeUndefined();

    const again = await openDelete();
    expect(wire.calls("thread.delete_set_preview")).toHaveLength(2);
    expect(again.disabled || again.hasAttribute("aria-disabled")).toBe(true);
    await act(async () => { again.click(); });
    expect(wire.calls("thread.delete_set")).toHaveLength(1);

    db.answered.delete(sent.id);
    await drain();
    view.paint();
    expect(wire.calls("thread.delete_set")).toHaveLength(1);
    expect(again.disabled || again.hasAttribute("aria-disabled")).toBe(false);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); }
});

it("blocks every action on rows the current instance has not confirmed, and ends an open review when that proof ends (Studio #670)", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const view = fixture(host);
  const titles = [t("thread.trim"), t("largeThreads.delete"), t("largeThreads.exportDelete")].map(title => `${t("largeThreads.review")} ${title}`);
  const reviews = (disabled: string | null) => [...host.querySelectorAll<HTMLButtonElement>("[data-row-text-action] button")].filter(b => b.getAttribute("aria-disabled") === disabled).map(b => b.getAttribute("aria-label"));
  try {
    view.paint();
    click(view.archivedRow()!.querySelector("[data-row-text-action] button")!);
    click(view.rowAction("largeThreads.exportDelete"));
    expect(dialog()).not.toBeNull();
    act(() => view.update({ confirmed: false })); view.paint();
    expect(dialog()).toBeNull();
    expect(reviews("true")).toEqual(titles);
    click(view.rowAction("largeThreads.exportDelete"));
    expect(dialog()).toBeNull();
    act(() => view.update({ confirmed: true })); view.paint();
    expect(reviews(null)).toEqual(titles);
  } finally { act(() => render(null, host)); host.remove(); }
});

it("keeps Measure, More and Refresh in their place, with the focus, while the connection or a read blocks them (Studio #670)", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const measure = vi.fn(), more = vi.fn(), refresh = vi.fn();
  const view = fixture(host, { commands: { measure, more, refresh } });
  const keys = ["largeThreads.all", "largeThreads.selected", "threads.more", "common.refresh"] as const;
  try {
    act(() => view.update({ cursor: "next", stale: true })); view.paint();
    const before = keys.map(key => button(host, key));
    before[0]!.focus();
    for (const blocked of [
      { confirmed: false, moreBlock: "unavailable", readable: false, loading: false },
      { confirmed: false, moreBlock: "busy", readable: true, loading: true },
    ] as const) {
      act(() => view.update(blocked)); view.paint();
      expect(before.map(b => host.contains(b))).toEqual(keys.map(() => true));
      expect(before.map(b => b.getAttribute("aria-disabled"))).toEqual(keys.map(() => "true"));
      expect(document.activeElement).toBe(before[0]);
      expect(host.textContent).not.toContain(t("common.loading"));
      act(() => before.forEach(b => b.click()));
    }
    expect([measure, more, refresh].map(run => run.mock.calls.length)).toEqual([0, 0, 0]);
    act(() => view.update({ confirmed: true, moreBlock: undefined, readable: true, loading: false })); view.paint();
    act(() => before.forEach(b => b.click()));
    expect([measure, more, refresh].map(run => run.mock.calls.length)).toEqual([2, 1, 1]);
  } finally { act(() => render(null, host)); host.remove(); }
});

it("puts Retry in the failure of a refused list read, and keeps Refresh for the changed-list note alone (Studio #670)", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const refresh = vi.fn();
  const view = fixture(host, { commands: { refresh } });
  try {
    act(() => view.update({ stale: true, listError: "refused" })); view.paint();
    const retry = button(host, "action.retry");
    expect(retry.closest(".notice")?.textContent).toContain(t("largeThreads.listFailed", { reason: "refused" }));
    expect(retry.classList.contains("btn-retry")).toBe(true);
    expect(button(host, "common.refresh")).toBeUndefined();
    click(retry);
    expect(refresh).toHaveBeenCalledOnce();
    act(() => view.update({ loading: true, confirmed: false })); view.paint();
    expect(button(host, "action.retry")).toBe(retry);
    expect([retry.getAttribute("aria-disabled"), document.activeElement === retry]).toEqual(["true", true]);
    act(() => view.update({ loading: false, confirmed: true, listError: undefined })); view.paint();
    expect(button(host, "action.retry")).toBeUndefined();
    expect(button(host, "common.refresh")).toBeDefined();
  } finally { act(() => render(null, host)); host.remove(); }
});

const listed = (call: { command: string; args?: unknown }) => { const args = call.args as { order?: string; archived?: string; limit?: number }; return call.command === "thread.list" && args.order === "created" && args.archived === "include" && args.limit === 50; };
/** The page itself over the real store: its list reads are answered by the test. */
async function page() {
  const { t: wire, model } = await fixtureModel({ desktop: true, operationEpoch: "epoch", ownerResponds: call => !listed(call) });
  const host = document.body.appendChild(document.createElement("div"));
  /** Settles when the page itself shows it. */
  const shown = (test: () => boolean) => new Promise<void>(resolve => {
    if (test()) return resolve();
    const seen = new MutationObserver(() => { if (test()) { seen.disconnect(); resolve(); } });
    seen.observe(host, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  const list = () => wire.request("thread.list", listed);
  const answer = async (call: { id: number }) => {
    wire.ok(call.id, { items: [summary("one", { title: "Duplicate" })] });
    await shown(() => !!host.querySelector(".list-row"));
  };
  const owner = (instance_id: string, operation_epoch: string) => ({ state: "connected" as const, info: { protocol_version: 5, instance_id, operation_epoch, capabilities: ["history.window", "events.named_request_fence"] } });
  const first = list();
  act(() => render(<OverlayHost><LargeThreads model={model} onBack={() => {}} /></OverlayHost>, host));
  const rowAction = (key: Parameters<typeof t>[0]) => [...host.querySelectorAll<HTMLElement>(".list-row")].find(el => el.querySelector(".panel-list-title")?.textContent === t(key))!.querySelector("button")!;
  return { wire, host, list, first, answer, owner, rowAction, shown, close: () => { act(() => render(null, host)); model.dispose(); host.remove(); } };
}

it("opens Delete on a row a restarted Core has confirmed again (Studio #670)", async () => {
  const f = await page();
  try {
    await f.answer(await f.first);
    click(f.host.querySelector("[data-row-text-action] button")!);
    const again = f.list();
    act(() => f.wire.push({ t: "owner", event: "restarted", owner: f.owner("i2", "epoch-2") }));
    const confirming = await again;
    expect(f.rowAction("largeThreads.delete").getAttribute("aria-disabled")).toBe("true");
    await f.answer(confirming);
    await f.shown(() => f.rowAction("largeThreads.delete").getAttribute("aria-disabled") === null);
    click(f.rowAction("largeThreads.delete"));
    expect(dialog().textContent).toContain(t("sheet.title.deleteThreads"));
  } finally { f.close(); }
});

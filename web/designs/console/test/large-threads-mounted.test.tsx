// @vitest-environment happy-dom
import { signal } from "@preact/signals-core";
import "@preact/signals";

import { summary } from "../../../data/test/harness";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { formatClock } from "../../../ui-core/src";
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
import { accessibleDescription } from "./fixtures/accessible-name";

const t = translator("en");
const two = { thread_id: "two", title: "Duplicate", archived: true };
const one = { thread_id: "one", title: "Duplicate", archived: false };
const size = { total: 19, history: 12, raw: 4, managed: 3, measuredAt: "2026-12-06T12:00:00Z" };
const click = (el: HTMLElement) => act(() => { el.focus(); el.click(); });
const button = (root: ParentNode, key: Parameters<typeof t>[0]) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === t(key))!;
/** The Thread list's rows, not the Measurement card's facts. */
const THREAD_ROWS = 'section[aria-label="Threads"] .list-row';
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
  const view = () => <LargeThreadsView t={t} language="en" localDate="2026-12-06" snapshot={snapshot.value} focusReturn={focusReturn} onBack={noop} blocked={false} canConsult consultScope={scope}
    commands={actions} exportState={exportState.value} renderDelete={options.renderDelete ?? (() => null)} />;
  const paint = () => act(() => render(<ConnectionStatus.Provider value="connection-status"><OverlayHost>{view()}</OverlayHost></ConnectionStatus.Provider>, host));
  const archivedRow = () => [...host.querySelectorAll<HTMLElement>(THREAD_ROWS)].find(el => el.textContent?.includes("Duplicate") && el.textContent.includes(t("largeThreads.archived")));
  const rowAction = (key: Parameters<typeof t>[0]) => [...host.querySelectorAll<HTMLElement>("[data-panel-row-navigation]")].find(el => el.querySelector(".panel-list-title")?.textContent === t(key))!.querySelector("button")!;
  return { update, exportState, paint, archivedRow, rowAction, focusReturn };
}

it.each(["return", "is unavailable", "elsewhere"] as const)("hands focus back appropriately when the initiating control %s", disposition => {
  const host = document.body.appendChild(document.createElement("div"));
  const view = fixture(host);
  try {
    view.paint();
    expect(view.archivedRow()?.textContent).toContain("19 B");
    const firstPlace = button(host, "largeThreads.all");
    click(button(host, "largeThreads.selected"));
    act(() => view.update({ pending: { threadId: "two", name: "Duplicate" } }));
    view.paint();
    // Stop takes Measure all's place: the same Button (Studio #671).
    const stop = button(host, "largeThreads.stop");
    expect([stop, button(host, "largeThreads.all")]).toEqual([firstPlace, undefined]);
    expect(document.activeElement).toBe(stop);
    expect(view.archivedRow()?.textContent).toContain(t("largeThreads.rowMeasuring"));
    expect([...host.querySelectorAll(THREAD_ROWS)].filter(el => el.textContent?.includes(t("largeThreads.rowMeasuring")))).toEqual([view.archivedRow()]);
    click(stop);
    act(() => view.update({ pending: { threadId: "two", name: "Duplicate", stopping: true } }));
    view.paint();
    expect(document.activeElement).toBe(stop);
    expect([stop.getAttribute("aria-busy"), accessibleDescription(stop)]).toEqual(["true", t("largeThreads.stopping", { name: "Duplicate" })]);
    act(() => view.update({ pending: { threadId: "two", name: "Duplicate", stopping: true, finishBeforeStop: true } }));
    view.paint();
    expect([document.activeElement === stop, accessibleDescription(stop)]).toEqual([true, t("largeThreads.finishBeforeStop", { name: "Duplicate" })]);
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
    target={{ threadIds: [row.thread_id], session: actions.selection.value.session, titleOf: () => row.title, effect: "sheet.delete.setSpace", claimClosedFailure: () => () => { throw new Error("no closed failure"); } }}
    getReturnFocusTarget={returnFocus} onClose={close} /> });
  try {
    view.paint();
    click(view.archivedRow()!.querySelector("button")!); click(view.rowAction("largeThreads.exportDelete"));
    // What the delete gives back to disk is said where the person decides on space (Studio #671).
    expect(dialog().querySelector(".sheet-steps")?.textContent).toContain("the measured total is not the amount returned to disk");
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
    expect(accessibleDescription(dialog())).toBe(t("sheet.delete.setSpace", { n: 1 }));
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
    click([...host.querySelectorAll<HTMLElement>(THREAD_ROWS)].find(row => row !== view.archivedRow())!.querySelector("button")!);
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
    expect([...host.querySelectorAll(THREAD_ROWS)]).toEqual([view.archivedRow()]);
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
      onList={() => {}} listButtonRef={null} listFailure={undefined} onDelete={() => {}} onEditTags={() => {}} onMove={() => {}} /> : null;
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
    const rowOne = () => [...host.querySelectorAll<HTMLElement>(THREAD_ROWS)].find(row => row !== view.archivedRow())!;
    const parts = (row: HTMLElement) => ({ row, check: row.querySelector("input[type=checkbox]"), title: row.querySelector(".panel-list-title"), value: row.querySelector(".panel-storage-size"),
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

it("opens the detail from the row and selects only from its checkbox (Studio #605, #671)", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const select = vi.fn<(id: string, checked: boolean) => void>();
  const view = fixture(host, { commands: { select } });
  try {
    view.paint();
    const rowOne = () => [...host.querySelectorAll<HTMLElement>(THREAD_ROWS)].find(row => row !== view.archivedRow())!;
    act(() => rowOne().querySelector<HTMLInputElement>("input[type=checkbox]")!.click());
    expect(select).toHaveBeenCalledExactlyOnceWith("one", true);
    expect(rowOne().querySelector("input")?.getAttribute("aria-label")).toBe("Duplicate");
    expect(button(host, "largeThreads.backList")).toBeUndefined();
    click(rowOne().querySelector<HTMLElement>(".panel-list-title")!.closest("button")!);
    expect(select).toHaveBeenCalledOnce();
    expect(button(host, "largeThreads.backList")).toBeDefined();
    const actions = [...host.querySelectorAll<HTMLButtonElement>("[data-panel-row-navigation] > button")].map(b => b.textContent);
    expect(actions).toEqual([t("thread.trim"), t("action.archive"), t("largeThreads.exportDelete"), t("largeThreads.delete")]);
  } finally { act(() => render(null, host)); host.remove(); }
});

it("shows Core's three amounts, their total and the measured time in the detail, and only the measured time's word when unmeasured (Studio #671)", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const view = fixture(host);
  const facts = () => [...host.querySelectorAll<HTMLElement>('section[aria-label="Logical usage"] .list-row')].map(row => [row.querySelector(".panel-list-title")?.textContent, row.querySelector(".panel-storage-size")?.textContent]);
  try {
    view.paint();
    click(view.archivedRow()!.querySelector("button")!);
    expect(facts()).toEqual([[t("largeThreads.total"), "19 B"], [t("largeThreads.historyPart"), "12 B"], [t("largeThreads.raw"), "4 B"], [t("largeThreads.managed"), "3 B"],
      [t("largeThreads.measurement"), formatClock(size.measuredAt, false, "2026-12-06", "en")]]);
    expect(host.querySelector('section[aria-label="Logical usage"] time')?.getAttribute("datetime")).toBe(size.measuredAt);
    // The page does not explain itself: a size row is its name and its value only.
    expect(host.querySelector('section[aria-label="Logical usage"]')?.textContent).not.toContain("History may be shared");
    act(() => view.update({ sizes: new Map() })); view.paint();
    expect(facts()).toEqual([[t("largeThreads.measurement"), t("largeThreads.unmeasured")]]);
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
  const titles = [t("thread.trim"), t("largeThreads.exportDelete"), t("largeThreads.delete")];
  const reviews = (disabled: string | null) => [...host.querySelectorAll<HTMLButtonElement>("[data-panel-row-navigation] > button")].filter(b => b.getAttribute("aria-disabled") === disabled).map(b => b.textContent);
  try {
    view.paint();
    click(view.archivedRow()!.querySelector("button")!);
    click(view.rowAction("largeThreads.exportDelete"));
    expect(dialog()).not.toBeNull();
    act(() => view.update({ confirmed: false, readable: false })); view.paint();
    expect(dialog()).toBeNull();
    expect(reviews("true")).toEqual(titles);
    // Named by the status bar's connection status, focusable (Studio #671).
    expect(view.rowAction("thread.trim").getAttribute("aria-describedby")).toBe("connection-status");
    act(() => view.update({ readable: true })); view.paint();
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
  const keys = ["largeThreads.all", "largeThreads.selected", "section.showMore", "common.refresh"] as const;
  try {
    act(() => view.update({ cursor: "next" })); view.paint();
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

it("puts Retry in the list's failure of a refused read; Refresh stays in the Measurement heading (Studio #670, #671)", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const refresh = vi.fn();
  const view = fixture(host, { commands: { refresh } });
  try {
    view.paint();
    const reload = button(host, "common.refresh");
    expect(reload.closest('[data-section-slot="action-lane"]')?.closest("section")?.getAttribute("aria-label")).toBe(t("largeThreads.measurement"));
    act(() => view.update({ listError: "refused" })); view.paint();
    const retry = host.querySelector<HTMLButtonElement>(".btn-retry")!;
    expect(retry.closest("section")?.getAttribute("aria-label")).toBe(t("largeThreads.threads"));
    expect(retry.closest(".notice")?.textContent).toContain(t("section.namedStale", { subject: t("largeThreads.list") }));
    expect(retry.classList.contains("btn-retry")).toBe(true);
    expect(button(host, "common.refresh")).toBe(reload);
    click(retry);
    expect(refresh).toHaveBeenCalledOnce();
    act(() => view.update({ loading: true, confirmed: false })); view.paint();
    expect(host.querySelector(".btn-retry")).toBe(retry);
    expect([retry.getAttribute("aria-disabled"), document.activeElement === retry, reload.getAttribute("aria-busy")]).toEqual(["true", true, "true"]);
    act(() => view.update({ loading: false, confirmed: true, listError: undefined })); view.paint();
    expect(host.querySelector(".btn-retry")).toBeNull();
    expect(button(host, "common.refresh")).toBe(reload);
  } finally { act(() => render(null, host)); host.remove(); }
});

it("says a changed list by holding the measure actions in place with its words, keeping rows, sizes and selection (Studio #671)", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const measure = vi.fn();
  const view = fixture(host, { commands: { measure } });
  try {
    view.paint();
    const all = button(host, "largeThreads.all"), selected = button(host, "largeThreads.selected");
    const rows = [...host.querySelectorAll(THREAD_ROWS)];
    // Every box a card or row can stand in, but the words an action names itself with (its tooltip bubble).
    const boxes = () => [...host.querySelectorAll('section, section *')].filter(el => !el.closest('[popover]'));
    const before = boxes();
    act(() => view.update({ stale: true })); view.paint();
    // From fresh to changed no element comes or goes, so no row and no card moves.
    expect(boxes()).toEqual(before);
    expect([button(host, "largeThreads.all"), button(host, "largeThreads.selected")]).toEqual([all, selected]);
    for (const b of [all, selected]) expect([b.getAttribute("aria-disabled"), b.getAttribute("aria-describedby"), b.disabled]).toEqual(["true", b.nextElementSibling?.id, false]);
    for (const b of [all, selected]) expect([accessibleDescription(b), b.nextElementSibling?.getAttribute("role")]).toEqual([t("largeThreads.stale"), "tooltip"]);
    act(() => { all.click(); selected.click(); });
    expect(measure).not.toHaveBeenCalled();
    expect([...host.querySelectorAll(THREAD_ROWS)]).toEqual(rows);
    expect(view.archivedRow()?.textContent).toContain("19 B");
    expect(view.archivedRow()?.querySelector("input")?.checked).toBe(true);
    act(() => view.update({ stale: false })); view.paint();
    expect([boxes(), accessibleDescription(all), all.getAttribute("aria-disabled")]).toEqual([before, "", null]);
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
    // The Thread's row in the list, or its action rows in its open detail.
    await shown(() => !!host.querySelector(`${THREAD_ROWS}, [data-panel-row-navigation]`));
  };
  const owner = (instance_id: string, operation_epoch: string) => ({ state: "connected" as const, info: { protocol_version: 5, instance_id, operation_epoch, capabilities: ["history.window", "events.named_request_fence"] } });
  const first = list();
  act(() => render(<OverlayHost><LargeThreads model={model} onBack={() => {}} /></OverlayHost>, host));
  const rowAction = (key: Parameters<typeof t>[0]) => [...host.querySelectorAll<HTMLElement>("[data-panel-row-navigation]")].find(el => el.querySelector(".panel-list-title")?.textContent === t(key))!.querySelector("button")!;
  return { wire, host, list, first, answer, owner, rowAction, shown, close: () => { act(() => render(null, host)); model.dispose(); host.remove(); } };
}

it("opens Delete on a row a restarted Core has confirmed again (Studio #670)", async () => {
  const f = await page();
  try {
    await f.answer(await f.first);
    click(f.host.querySelector<HTMLElement>(`${THREAD_ROWS} button`)!);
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

it.each([false, true])("shows the Archive outcome at its action (unanswered: %s)", async unanswered => {
  const f = await page();
  try {
    await f.answer(await f.first);
    click(f.host.querySelector<HTMLElement>(`${THREAD_ROWS} button`)!);
    click(f.rowAction("action.archive"));
    const archive = f.wire.request("thread.archive", call => (call.args as { thread_ids?: string[] }).thread_ids?.join() === "one");
    click(button(dialog(), "sheet.title.archiveThread"));
    const call = await archive;
    const words = t(unanswered ? "refusal.kind.unconfirmed" : "refusal.code.io_failed");
    const notices = () => [...f.host.querySelectorAll('[role="alert"]')].filter(alert => alert.textContent === words);
    await act(async () => {
      if (unanswered) f.wire.push({ t: "result", id: call.id, error: { code: "call_lost", message: "no answer arrived" } });
      else f.wire.ownerError(call.id, "io_failed", "private refusal");
    });
    await f.shown(() => notices().length > 0);
    expect(notices()).toHaveLength(1);
    expect(f.host.textContent).not.toContain(t("refusal.read"));
    expect(f.rowAction("action.archive")).toBeDefined();
  } finally { f.close(); }
});

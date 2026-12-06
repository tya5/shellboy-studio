// @vitest-environment happy-dom
import { computed, signal } from "@preact/signals-core";
import "@preact/signals";

import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { render } from "../../../test/mounted-render";
import { LargeThreadsView, type LargeThreadsSnapshot, type LargeThreadsViewProps } from "../screens/LargeThreads";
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
  const surface = signal<"list" | "conversation">("list");
  const update = (patch: Partial<LargeThreadsSnapshot>) => { snapshot.value = { ...snapshot.peek(), ...patch }; };
  const actions = { measure: vi.fn<LargeThreadsViewProps["commands"]["measure"]>(), stop: vi.fn(), select: vi.fn(), refresh: vi.fn(), more: vi.fn(),
    trim: vi.fn<LargeThreadsViewProps["commands"]["trim"]>(), archive: vi.fn(), export: vi.fn(), retire: vi.fn(() => { exportState.value = undefined; }),
    startDelete: vi.fn(() => true), consult: vi.fn(async () => undefined) };
  const scope = {};
  const paint = (conversation?: () => preact.ComponentChildren) => act(() => render(<OverlayHost>{surface.value === "list"
    ? <LargeThreadsView t={t} snapshot={snapshot.value} onBack={() => {}} blocked={false} canConsult consultScope={scope}
      commands={actions} exportState={exportState.value} renderDelete={(row, close) => <div role="region" aria-label="Delete review"><button onClick={close}>{row.thread_id}</button></div>} />
    : conversation?.()}</OverlayHost>, host));
  const archivedRow = () => [...host.querySelectorAll<HTMLElement>(".setting-row")].find(el => el.textContent?.includes("Duplicate") && el.textContent.includes(t("largeThreads.archived")));
  const rowAction = (key: Parameters<typeof t>[0]) => [...host.querySelectorAll<HTMLElement>(".setting-row")].find(el => el.textContent?.startsWith(t(key)))!.querySelector("button")!;
  return { snapshot, update, exportState, surface, actions, paint, archivedRow, rowAction };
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

it("uses the exact duplicate for Trim, separates export receipts and opens an independent Delete review", async () => {
  const { model } = await fixtureModel({ desktop: true, operationEpoch: "epoch" });
  const host = document.body.appendChild(document.createElement("div"));
  const view = fixture(host);
  const preview = vi.spyOn(model.ops, "previewThreadTrim").mockImplementation(async id => ({ ok: true, value: {
    threadId: id, sourceIds: [id === "two" ? "exact-original-two" : "wrong-original"], marker: "reviewed", timeSpan: null,
    logicalBytes: 12, summaries: 1, spills: 0, protectedSources: 0, sharedSummaries: 0, sharedSpills: 0, spillRetrievalLost: false,
  } }));
  const clipboard = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  const header = { t: model.t, selectedRow: signal(undefined), data: model.data,
    details: computed(() => ({ thread_id: model.route.value.threadId ?? "", title: "Duplicate", cwd: "/project", connection: "provider", model: "model", shells_count: 0 })) };
  view.actions.trim.mockImplementation(id => { model.openThreadTrim(id, "i1", "epoch"); view.surface.value = "conversation"; });
  const conversation = () => <ThreadHeader model={header} trimModel={model} actions={model.threadActions.peek()} fallback={() => null} settings={false}
    onSettings={() => {}} onList={() => {}} listButtonRef={null} onDelete={() => {}} onEditTags={() => {}} onMove={() => {}} />;
  const inspect = () => click(view.archivedRow()!.querySelector("button")!);
  try {
    view.paint(conversation);
    inspect(); click(view.rowAction("thread.trim")); view.paint(conversation);
    await preview.mock.results[0]!.value; view.paint(conversation);
    expect(preview.mock.calls[0]?.slice(0, 2)).toEqual(["two", "i1"]);
    click(button(dialog(), "thread.trimCopy"));
    expect(clipboard).toHaveBeenCalledWith("exact-original-two");
    act(() => { view.surface.value = "list"; }); view.paint(conversation);
    inspect(); click(view.rowAction("largeThreads.exportDelete"));
    click(button(dialog(), "thread.trimExport"));
    expect(view.actions.export).toHaveBeenCalledWith("two");
    act(() => { view.exportState.value = "handedOff"; });
    view.paint(conversation);
    expect(dialog().textContent).toContain(t("thread.trimExport.handedOff"));
    expect(view.actions.startDelete).not.toHaveBeenCalled();
    act(() => { view.exportState.value = "saved"; });
    view.paint(conversation);
    expect(dialog().textContent).toContain(t("thread.trimExport.saved"));
    click(button(dialog(), "largeThreads.reviewDelete"));
    expect(view.actions.startDelete).toHaveBeenCalledWith(two);
    expect(host.querySelector('[aria-label="Delete review"]')?.textContent).toBe("two");
  } finally { clipboard.mockRestore(); act(() => render(null, host)); host.remove(); model.dispose(); }
});

it("renders distinct Archive refusal publications and Consult does not request facts", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const view = fixture(host);
  try {
    view.paint();
    act(() => { button(host, "storage.cleanupConsult").form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(view.actions.consult).toHaveBeenCalledWith("");
    for (const command of [view.actions.measure, view.actions.more, view.actions.refresh]) expect(command).not.toHaveBeenCalled();
    const active = [...host.querySelectorAll(".setting-row")].find(row => row.textContent?.includes("Duplicate") && !row.textContent.includes(t("largeThreads.archived")))!;
    click(button(active, "largeThreads.review"));
    const archive = () => { click(view.rowAction("action.archive")); click(button(dialog(), "action.archive")); };
    archive();
    expect(view.actions.archive).toHaveBeenCalledWith("one");
    act(() => view.update({ error: "Fixture storage refused" }));
    expect(view.rowAction("action.archive")).toBeDefined();
    archive();
    act(() => view.update({ rows: new Map([["two", two]]), error: "Fixture target gone" }));
    view.paint();
    expect(host.textContent).toContain("Fixture target gone");
    expect(host.querySelectorAll(".setting-row")).toHaveLength(1);
  } finally { act(() => render(null, host)); host.remove(); }
});

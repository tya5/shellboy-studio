import { countFact } from "../system/components/StableValue";
import { ThreadActionScope } from "../../../data/src/thread-action-scope";
import { ThreadActions } from "../../../ui-core/src/branching";
// @vitest-environment happy-dom
import "@preact/signals";
// @ts-expect-error Node file reads are used to verify media-scoped source CSS under Vitest.
import { readFileSync } from "node:fs";
import "../system/tokens/console.css";
import "../system/components.css";
import { render as drawFixture, type ComponentChildren } from "preact";
import { OverlayHost } from "../system/components/OverlayHost";

const render = (node: ComponentChildren, host: HTMLElement) => drawFixture(node == null ? null : <OverlayHost>{node}</OverlayHost>, host);
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { ThreadDeleteDialog } from "../system/components/ThreadDeleteDialog";
import { ThreadItem } from "../system/components/ThreadItem";
import { SelectRow } from "../system/components/SelectRow";
import { threadMenuEntries } from "../system/components/thread-menu";
import type { MenuEntry } from "../system/components/Menu";
import { threadControls, type AppModel } from "../../../ui-core/src";
import type { ThreadDetails, ThreadSummary } from "../../../data/src";

function readSystemCss(file: string): string {
  const text = readFileSync(`designs/console/system/${file}`, "utf8");
  if (file !== "components.css") return text;
  return text.replace(/@import\s+["']([^"']+)["'];/g, (_match: string, specifier: string) => readSystemCss(specifier.replace(/^\.\//, "")));
}
const rowActionCss = readSystemCss("components.css");
const popoverLayerRule = rowActionCss.match(/\.popover-dismiss-layer\{([^}]*)\}/)?.[1] ?? "";
const popoverPanelRule = rowActionCss.match(/\.popover-panel\{([^}]*)\}/)?.[1] ?? "";
const layoutCss = readFileSync("designs/console/system/layout.css", "utf8");
const popoverZ = Number(readFileSync("designs/console/system/tokens/console.css", "utf8").match(/--z-popover:\s*(\d+)/)?.[1]);
const pageZIndices = [...layoutCss.matchAll(/z-index:(\d+)/g)].map((match) => Number(match[1]));
function expectModalLayerStack() {
  expect(popoverLayerRule).toMatch(/position:fixed/);
  expect(popoverLayerRule).toMatch(/inset:0/);
  expect(popoverLayerRule).toMatch(/z-index:var\(--z-popover\)/);
  expect(popoverPanelRule).toMatch(/z-index:var\(--z-popover\)/);
  expect(popoverZ).toBeGreaterThan(Math.max(...pageZIndices));
  expect([...document.body.querySelectorAll<HTMLElement>(".popover-dismiss-layer, .popover-panel")].map((el) => el.classList.contains("popover-dismiss-layer") ? "layer" : "panel")).toEqual(["layer", "panel"]);
}
const row = { thread_id: "t1", title: "One", cwd: "/tmp", state: "idle", activity: "idle", updated_at: "now", excerpt: "" } as ThreadSummary;
const rowMenu = { label: "Thread row menu", entries: [{ key: "archive", label: "Archive", icon: "action.archive" }] satisfies MenuEntry[] };
function menuModel() {
  return { t: { value: (key: string) => key }, actionError: { value: undefined }, selectedId: { value: undefined }, controls: { value: undefined }, ops: { threadContext: (threadId: string) => ({ owner: { endpoint: "test" }, threadId }), threadArchive: vi.fn(async () => ({ ok: true })), threadUnarchive: vi.fn(async () => ({ ok: true })) } } as unknown as AppModel;
}
function expectVisibleMenu() {
  const popover = document.body.querySelector<HTMLElement>(".popover-panel");
  expect(popover).not.toBeNull();
  expect(popover!.style.visibility).not.toBe("hidden");
  expect(popover!.querySelector('[role="menu"]')).not.toBeNull();
  expect(popover!.querySelector('[role="menuitem"]')?.textContent).toBe("Archive");
}
function treeRow(title: string, current = false) {
  return <ThreadItem href="#" title={title} status={undefined} statusLabel="" depth={0} current={current} menu={rowMenu} />;
}
function selectRow(title: string, checked = false) {
  return <SelectRow title={title} href="#" status={null} depth={0} checked={checked} checkLabel="select" onToggle={() => {}} menu={rowMenu} />;
}


describe("Thread row menu and delete", () => {
  it("offers Stop for any live Run and Retry only in recovery, from the activity and not the mark", () => {
    const model = menuModel();
    const labels = (activity: string, awaiting = 0) => threadMenuEntries(model, { ...row, activity, awaiting_named_count: awaiting }, vi.fn(), new ThreadActions(model.ops, new ThreadActionScope())).filter((entry): entry is Exclude<MenuEntry, { separator: true }> => !("separator" in entry)).filter((entry) => !entry.disabled).map((entry) => entry.label);
    expect(labels("tools")).toContain("action.stop");
    expect(labels("tools")).not.toContain("action.retry");
    // #107: a Run inside `shellboy wait`, and a running Thread whose open question shows the awaiting mark.
    expect(labels("waiting")).toContain("action.stop");
    expect(labels("tools", 1)).toContain("action.stop");
    expect(labels("recovery")).toContain("action.retry");
    expect(labels("recovery")).toContain("action.stop");
    expect(labels("recovery", 1)).toContain("action.retry");
    expect(labels("failed")).not.toContain("action.retry");
    expect(labels("failed")).not.toContain("action.stop");
    expect(labels("idle")).not.toContain("action.stop");
    expect(labels("idle")).not.toContain("action.retry");
    expect(labels("completed", 1)).not.toContain("action.stop");
    const entries = threadMenuEntries(model, row, vi.fn(), new ThreadActions(model.ops, new ThreadActionScope()));
    expect(entries.find((entry) => entry.key === "archive")).toMatchObject({ icon: "action.archive" });
    expect(entries.find((entry) => entry.key === "stop")).toMatchObject({ icon: "action.stop" });
    expect(entries.find((entry) => entry.key === "retry")).toMatchObject({ icon: "action.retry" });
    expect(entries.find((entry) => entry.key === "delete")).toMatchObject({ icon: "action.delete" });
    const archived = { ...row, archived_at: "now" } as ThreadSummary;
    expect(threadMenuEntries(model, archived, vi.fn(), new ThreadActions(model.ops, new ThreadActionScope())).find((entry) => entry.key === "archive")).toMatchObject({ icon: "action.unarchive" });
  });
  it("names the reason when Retry finds no Run or cannot read the Thread", async () => {
    const model = menuModel();
    const retry = async (threadGet: () => Promise<unknown>) => {
      (model as unknown as { ops: Record<string, unknown> }).ops.threadGet = vi.fn(threadGet);
      const actions = new ThreadActions(model.ops, new ThreadActionScope());
      const entry = threadMenuEntries(model, { ...row, activity: "recovery" }, vi.fn(), actions).find((item) => item.key === "retry") as Exclude<MenuEntry, { separator: true }>;
      await act(async () => { await entry.onSelect!(null, null); });
      return actions.feedback.value;
    };
    expect(await retry(async () => ({ ok: true, value: { thread_id: "t1" } }))).toBe("action.retryNoRun");
    expect(await retry(async () => ({ ok: false, error: { kind: "owner", message: "thread not found" } }))).toBe("thread not found");
  });
  it("never sends Retry after the agent's refusal (#566)", async () => {
    const refusal = JSON.stringify({ message: "The agent refused to continue the Turn.", details: { agent_failure_reason: { agent_stopped: { stop_reason: "refusal" } } } });
    const model = menuModel();
    const ops = (model as unknown as { ops: Record<string, unknown> }).ops;
    ops.runRetry = vi.fn(async () => ({ ok: true }));
    const recovering = { ...row, activity: "recovery" };
    const retryEntry = (actions = new ThreadActions(model.ops, new ThreadActionScope())) =>
      threadMenuEntries(model, recovering, vi.fn(), actions).find((item) => item.key === "retry") as Exclude<MenuEntry, { separator: true }>;
    // The open Thread's projection already holds the refusal: Retry is an inert item with its reason.
    Object.assign(model, { selectedId: { value: "t1" }, controls: { value: threadControls({ summary: recovering, detail: { thread_id: "t1", run_id: "run-1", recovery_reason: refusal } as unknown as ThreadDetails, ownerId: "i1" }) } });
    expect(retryEntry()).toMatchObject({ disabled: true, disabledReason: "recovery.continue" });
    // Another Thread's row: the read at press finds the refusal and names it instead of retrying.
    Object.assign(model, { selectedId: { value: "other" } });
    ops.threadGet = vi.fn(async () => ({ ok: true, value: { thread_id: "t1", run_id: "run-1", recovery_reason: refusal } }));
    const actions = new ThreadActions(model.ops, new ThreadActionScope());
    const entry = retryEntry(actions);
    expect(entry.disabled).toBe(false);
    await act(async () => { await entry.onSelect!(null, null); });
    expect(actions.feedback.value).toBe("recovery.agentFailure.refused");
    expect(ops.runRetry).not.toHaveBeenCalled();
    // Core's typed `refused` is the same refusal.
    ops.threadGet = vi.fn(async () => ({ ok: true, value: { thread_id: "t1", run_id: "run-1", recovery_reason: JSON.stringify({ message: "The agent refused the request.", details: { agent_failure_reason: "refused" } }) } }));
    const typed = new ThreadActions(model.ops, new ThreadActionScope());
    await act(async () => { await retryEntry(typed).onSelect!(null, null); });
    expect(typed.feedback.value).toBe("recovery.agentFailure.refused");
    expect(ops.runRetry).not.toHaveBeenCalled();
    // Any other recovery still retries the read Run.
    ops.threadGet = vi.fn(async () => ({ ok: true, value: { thread_id: "t1", run_id: "run-1", recovery_reason: JSON.stringify({ message: "m", details: { agent_failure_reason: { agent_stopped: { stop_reason: "max_tokens" } } } }) } }));
    await act(async () => { await retryEntry().onSelect!(null, null); });
    expect(ops.runRetry).toHaveBeenCalledWith("run-1");
  });
  it("assigns the shared tag icon to Edit tags when that action is available", () => {
    const model = menuModel();
    const entries = threadMenuEntries(model, row, vi.fn(), new ThreadActions(model.ops, new ThreadActionScope()), { onEditTags: vi.fn() });
    expect(entries.find((entry) => entry.key === "edit-tags")).toMatchObject({ icon: "action.editTags", label: "sidebar.editTags" });
  });
  it("does not delete until preview loads and confirmation is pressed", async () => {
    const model = menuModel();
    let resolvePreview!: (result: { ok: true; value: { deletable_now: boolean; preview_marker: { thread_count: number; ids_hash: string }; selection: { thread_count: number }; blockers: { live_run_count: number; stopping_run_count: number; truncated: boolean }; preview_marker_unavailable_reason: undefined } }) => void;
    const order: string[] = [];
    const onClose = vi.fn(() => order.push("close"));
    model.ops.threadDeletePreview = vi.fn(() => new Promise((resolve) => { resolvePreview = resolve; })) as never;
    model.ops.threadDelete = vi.fn(async () => { order.push("delete"); return { ok: true }; }) as never;
    const host = document.createElement("div");
    const invokingControl = document.createElement("button");
    document.body.append(host, invokingControl);
    const actions = new ThreadActions(model.ops, new ThreadActionScope());
    const target = { threadId: row.thread_id, opener: invokingControl };
    actions.deletion.value = target;
    act(() => render(<ThreadDeleteDialog model={model} actions={actions} target={target} getReturnFocusTarget={() => invokingControl} onClose={onClose} />, host));
    const dialog = host.querySelector<HTMLDialogElement>("dialog[role=alertdialog]")!;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
    expect(dialog.getAttribute("aria-describedby")).toBe("thread-delete-description");
    expect(dialog.querySelector<HTMLButtonElement>(".work-sheet-head button")).toBe(document.activeElement);
    act(() => { dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })); });
    act(() => { dialog.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })); });
    expect(onClose).not.toHaveBeenCalled();
    expect(dialog.open).toBe(true);
    expect(model.ops.threadDelete).not.toHaveBeenCalled();
    await act(async () => { resolvePreview({ ok: true, value: { deletable_now: true, preview_marker: { thread_count: 1, ids_hash: "exact" }, selection: { thread_count: 1 }, blockers: { live_run_count: 0, stopping_run_count: 0, truncated: false }, preview_marker_unavailable_reason: undefined } }); });
    expect(model.ops.threadDelete).not.toHaveBeenCalled();
    const confirm = [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "thread.deleteConfirm")!;
    act(() => confirm.click());
    expect(order).toEqual(["close", "delete"]);
    expect(model.ops.threadDelete).toHaveBeenCalledWith("t1", { thread_count: 1, ids_hash: "exact" });
    render(null, host); host.remove(); invokingControl.remove();
  });

  it("reserves the full phone target away from the Thread link and activates only the menu", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const select = vi.fn();
    try {
      act(() => render(<ThreadItem href="#/conversation/t1" title="One" status={undefined} statusLabel=""
        depth={0} current={false} sidebar onSelect={select} menu={rowMenu} />, host));
      const row = host.querySelector("[data-sidebar-row]")!;
      const link = row.querySelector("a")!;
      const trigger = row.querySelector<HTMLButtonElement>("button[aria-haspopup=menu]")!;
      expect(trigger.closest("[data-row-action]")?.parentElement).toBe(link.parentElement);
      expect(link.contains(trigger)).toBe(false);
      const hash = location.hash;
      await act(async () => { trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); });
      expectVisibleMenu();
      expect(select).not.toHaveBeenCalled();
      expect(location.hash).toBe(hash);
    } finally { act(() => render(null, host)); host.remove(); }
  });

  it("keeps the indented current thread as one link with a separate action button", () => {
    const host = document.createElement("div");
    document.body.append(host);
    try {
      act(() => render(<ThreadItem href="#/conversation/child" linkId="thread-link-sidebar-child"
        title="A long nested thread title" status="running" statusLabel="Running" depth={2} treePosition={{ setsize: 1, posinset: 1 }} current pending={countFact(3)} sidebar menu={rowMenu} />, host));
      const row = host.querySelector<HTMLElement>("[data-thread-row]")!;
      const link = row.querySelector<HTMLAnchorElement>("a")!;
      expect(row.closest('[role="treeitem"]')?.getAttribute("aria-level")).toBe("3");

      expect(row.querySelectorAll("a")).toHaveLength(1);
      expect(link.id).toBe("thread-link-sidebar-child");
      expect(link.getAttribute("href")).toBe("#/conversation/child");
      expect(link.getAttribute("aria-current")).toBe("true");
      expect(link.textContent).toContain("A long nested thread title");
      expect(link.textContent).toContain("3");
      const trigger = row.querySelector<HTMLButtonElement>("[aria-haspopup=menu]")!;
      expect(trigger).not.toBeNull();
      expect(link.contains(trigger)).toBe(false);
    } finally {
      act(() => render(null, host));
      host.remove();
    }
  });
  it("opens a visible Menu from the ThreadItem button", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    act(() => render(treeRow("One"), host));
    const trigger = host.querySelector<HTMLButtonElement>("[aria-haspopup=menu]")!;
    expect(document.activeElement).not.toBe(trigger);
    act(() => { trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); });
    await act(async () => { await Promise.resolve(); });
    expectVisibleMenu();
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.activeElement).toBe(trigger);
    act(() => render(null, host)); host.remove();
  });
  it("uses keyboard modality for native Enter/Space activation of the row trigger", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    act(() => render(treeRow("One"), host));
    const trigger = host.querySelector<HTMLButtonElement>("[aria-haspopup=menu]")!;
    trigger.focus();
    act(() => { trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })); });
    await act(async () => { await Promise.resolve(); });
    expect(document.activeElement).toBe(document.body.querySelector('[role="menuitem"]'));
    act(() => render(null, host)); host.remove();
  });
  it("opens a visible Menu from the SelectRow button", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    act(() => render(selectRow("One"), host));
    await act(async () => { host.querySelector<HTMLButtonElement>("[aria-haspopup=menu]")!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); await Promise.resolve(); });
    expectVisibleMenu();
    act(() => render(null, host)); host.remove();
  });
  it("links the trigger and menu and places context menus at the pointer", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    act(() => render(treeRow("One"), host));
    const trigger = host.querySelector<HTMLButtonElement>("[aria-haspopup=menu]")!;
    expect(trigger.getAttribute("aria-controls")).toBeTruthy();
    await act(async () => { host.querySelector<HTMLElement>("[data-thread-row]")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 123, clientY: 234 })); await Promise.resolve(); });
    const menu = document.body.querySelector<HTMLElement>("[role=menu]")!;
    expect(menu.id).toBe(trigger.getAttribute("aria-controls"));
    expect(menu.getAttribute("aria-labelledby")).toBe(trigger.id);
    expect(document.body.querySelector<HTMLElement>(".popover-panel")!.style.left).toBe("123px");
    expect(document.body.querySelector<HTMLElement>(".popover-panel")!.style.top).toBe("234px");
    act(() => render(null, host)); host.remove();
  });
  it("opens the same visible Menu from row contextmenu", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    act(() => render(treeRow("One"), host));
    await act(async () => { host.querySelector<HTMLElement>("[data-thread-row]")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); await Promise.resolve(); });
    expectVisibleMenu();
    act(() => render(null, host)); host.remove();
  });
  it.each([["ThreadItem", treeRow], ["SelectRow", selectRow]] as const)("opens %s actions from a focused link with ArrowDown and restores that link", async (_name, makeRow) => {
    const host = document.createElement("div");
    document.body.append(host);
    try {
      act(() => render(makeRow("One", true), host));
      const link = host.querySelector<HTMLAnchorElement>("[data-thread-row] a")!;
      link.focus();
      const open = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
      await act(async () => { link.dispatchEvent(open); await Promise.resolve(); });
      expect(open.defaultPrevented).toBe(true);
      expectVisibleMenu();
      expect(document.activeElement).toBe(document.body.querySelector('[role="menuitem"]'));
      act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      expect(document.activeElement).toBe(link);
      expect(document.body.querySelector(".popover-panel")).toBeNull();
    } finally {
      act(() => render(null, host));
      host.remove();
    }
  });
  it("returns Escape focus to the link active before SelectRow contextmenu", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    act(() => render(selectRow("One"), host));
    const row = host.querySelector<HTMLElement>("[data-thread-row]")!;
    const link = row.querySelector<HTMLAnchorElement>("a")!;
    link.focus();
    expect(document.activeElement).toBe(link);
    await act(async () => { row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); await Promise.resolve(); });
    expectVisibleMenu();
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.activeElement).toBe(link);
    expect(document.body.querySelector(".popover-panel")).toBeNull();
    act(() => render(null, host)); host.remove();
  });
  it("outside pointer and contextmenu actions dismiss without reaching another row", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    act(() => render(<>{treeRow("One")}{treeRow("Two")}</>, host));
    const triggers = [...host.querySelectorAll<HTMLButtonElement>("[aria-haspopup=menu]")];
    const secondRow = host.querySelectorAll<HTMLElement>("[data-thread-row]")[1]!;
    const secondClick = vi.fn();
    const secondContextMenu = vi.fn();
    triggers[1]!.addEventListener("click", secondClick);
    secondRow.addEventListener("contextmenu", secondContextMenu);

    await act(async () => { triggers[0]!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); await Promise.resolve(); });
    expectVisibleMenu();
    expectModalLayerStack();
    let layer = document.body.querySelector<HTMLElement>(".popover-dismiss-layer")!;
    const clickDown = new PointerEvent("pointerdown", { bubbles: true, cancelable: true });
    act(() => { layer.dispatchEvent(clickDown); });
    expect(clickDown.defaultPrevented).toBe(true);
    expect(document.body.querySelector(".popover-panel")).not.toBeNull();
    layer = document.body.querySelector<HTMLElement>(".popover-dismiss-layer")!;
    const outsideClick = new MouseEvent("click", { bubbles: true, cancelable: true });
    act(() => { layer.dispatchEvent(outsideClick); });
    expect(outsideClick.defaultPrevented).toBe(true);
    expect(secondClick).not.toHaveBeenCalled();
    expect(triggers[1]!.getAttribute("aria-expanded")).toBe("false");
    expect(document.body.querySelector(".popover-dismiss-layer")).toBeNull();

    await act(async () => { triggers[0]!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); await Promise.resolve(); });
    layer = document.body.querySelector<HTMLElement>(".popover-dismiss-layer")!;
    act(() => { layer.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true })); });
    expect(document.body.querySelector(".popover-panel")).not.toBeNull();
    layer = document.body.querySelector<HTMLElement>(".popover-dismiss-layer")!;
    const outsideMenu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
    act(() => { layer.dispatchEvent(outsideMenu); });
    expect(outsideMenu.defaultPrevented).toBe(true);
    expect(secondContextMenu).not.toHaveBeenCalled();
    expect(document.body.querySelector(".popover-panel")).toBeNull();
    expect(triggers[1]!.getAttribute("aria-expanded")).toBe("false");
    act(() => render(null, host)); host.remove();
  });
  it("opens only one row menu at a time", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    act(() => render(<>{treeRow("One")}{treeRow("Two")}{selectRow("Three")}{selectRow("Four")}</>, host));
    const rows = [...host.querySelectorAll<HTMLElement>("[data-thread-row]")];
    expect(rows).toHaveLength(4);
    expect(rows.every((item) => item.querySelector(":scope > [data-row-action]") !== null)).toBe(true);
    const triggers = [...host.querySelectorAll<HTMLButtonElement>("[aria-haspopup=menu]")];
    act(() => { triggers[0]!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); });
    await act(async () => { await Promise.resolve(); });
    expect(document.body.querySelectorAll(".menu-popover")).toHaveLength(1);
    for (const trigger of triggers.slice(1)) {
      let layer = document.body.querySelector<HTMLElement>(".popover-dismiss-layer")!;
      act(() => { layer.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true })); });
      expect(document.body.querySelector(".popover-panel")).not.toBeNull();
      layer = document.body.querySelector<HTMLElement>(".popover-dismiss-layer")!;
      act(() => { layer.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(document.body.querySelectorAll(".menu-popover")).toHaveLength(0);
      act(() => { trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); });
      await act(async () => { await Promise.resolve(); });
      expect(document.body.querySelectorAll(".menu-popover")).toHaveLength(1);
    }
    act(() => render(null, host)); host.remove();
  });
});

// Studio 558 test 5: for the selected Thread, the sidebar menu's Stop and Retry agree with the status row's Retry
// and the Work tab's Stop everything, because all three read the one threadControls projection.
describe("selected Thread controls", () => {
  const activities = ["idle", "waiting", "receiving", "recovery", "stopping"];
  const states = ["idle", "recovery_wait"];
  const evidence = {
    "image recovering": { execution: { execution: { thread_id: "t1", run_id: "run", turn_id: "turn", recovering: true } } },
    "image running": { execution: { execution: { thread_id: "t1", run_id: "run", turn_id: "turn", recovering: false } } },
    "image idle": { execution: { execution: { thread_id: "t1", run_id: null, turn_id: null, recovering: false } } },
    "image unknown": { execution: {} },
    "detail with Run": { detail: { thread_id: "t1", run_id: "run", turn_id: "turn" } as unknown as ThreadDetails },
    "detail without Run": { detail: { thread_id: "t1" } as unknown as ThreadDetails },
    "detail reading": { detail: "reading" as const },
  };
  it.each(activities.flatMap(activity => states.flatMap(state => Object.keys(evidence).flatMap(kind => ["i1", undefined].map(ownerId => ({ activity, state, kind, ownerId }))))))(
    "%o", ({ activity, state, kind, ownerId }) => {
      const summary = { ...row, activity, state };
      const controls = threadControls({ summary, ownerId, ...evidence[kind as keyof typeof evidence] });
      const model = Object.assign(menuModel(), { selectedId: { value: "t1" }, controls: { value: controls } });
      const entries = threadMenuEntries(model, summary, vi.fn(), new ThreadActions(model.ops, new ThreadActionScope()));
      const enabled = (key: string) => !(entries.find(entry => "key" in entry && entry.key === key) as { disabled?: boolean }).disabled;
      // Work: Stop everything shows with the projection's Run. Status row: Retry is a live button with its target.
      expect(enabled("stop")).toBe("runId" in controls.stopRun);
      expect(enabled("retry")).toBe(!!controls.recovery && "target" in controls.recovery.retry);
    });
  it("enables Retry from a recovering image and keeps Stop off without a Run, whatever the row activity says", () => {
    const pick = (inputs: Parameters<typeof threadControls>[0]) => {
      const model = Object.assign(menuModel(), { selectedId: { value: "t1" }, controls: { value: threadControls(inputs) } });
      const entries = threadMenuEntries(model, inputs.summary as ThreadSummary, vi.fn(), new ThreadActions(model.ops, new ThreadActionScope()));
      return (key: string) => (entries.find(entry => "key" in entry && entry.key === key) as { disabled?: boolean }).disabled;
    };
    // (a) The row activity is waiting; the execution image says recovering.
    expect(pick({ summary: { ...row, activity: "waiting" }, ownerId: "i1", ...evidence["image recovering"] })("retry")).toBe(false);
    // (b) The row activity is waiting; thread.get has no Run.
    expect(pick({ summary: { ...row, activity: "waiting" }, ownerId: "i1", ...evidence["detail without Run"] })("stop")).toBe(true);
  });
});

import { FixtureConversation } from "./mounted-conversation-fixture";
import { WINDOW_NODES } from "../../../ui-core/src/window";
import { ViewportPlanner, type ViewportCut } from "../../../ui-core/src/viewport-planner";
// @vitest-environment happy-dom
import { screenData } from "./fixtures/screen-data";
import { signal } from "@preact/signals-core";
import { BandFeedback } from "../../../ui-core/src/band-feedback";
import { render } from "preact";
import { useReducer, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { activityLabel, statusLabel, threadControls, threadWork, translator } from "../../../ui-core/src";
import { fixtureConversation, fixtureModel } from "../../../ui-core/test/fixture";
import { Conversation, SavedConversationItems } from "../screens/Conversation";
import { render as drawMounted } from "../../../test/mounted-render";
import { conversationViewport } from "../screens/conversationViewport";
import { ConversationComposerView } from "../screens/ConversationComposer";
import { ConversationHeldView, ConversationStatusView } from "../screens/ConversationStatusView";
import { ConversationHistoryView, ConversationInspectorFrame, ConversationSurfaceView, PanelToggle, useConversationPanel, type ConversationHistoryInput } from "../screens/ConversationSurfaceView";
import { qualifiedSettingsDestination, transitionConversationSurface } from "../screens/conversation-surface-state";

import { ThreadSettingsPanel } from "../screens/ThreadSettingsPanel";
import { InstructionList } from "../screens/Instructions";
import { ThreadInstructionsBinding, useThreadSettingsDestination } from "../screens/thread-settings-destination";
import { PanelTabs } from "../system/components/PanelTabs";
import { ThreadHeader } from "../screens/ThreadHeader";
import { domPublication } from "../../../test-support/dom-publication";
import { CurrentSavedView } from "./conversation-fixture";
import { details, settle, summary } from "../../../data/test/harness";
import { ConversationHeader } from "../system/components/ConversationHeader";
import { OverlayHost } from "../system/components/OverlayHost";
import { ShellToggleSlot } from "../system/components/ShellToggle";
import { buttonAccessibleName } from "./fixtures/accessible-name";
import { OWN_SEND_STATES, OWN_SEND_THREAD, heldRowOwnSend, shownOwnSend } from "./fixtures/own-send";
import { ownSendRow } from "../../../ui-core/src/own-send-presentation";

const t = translator("en");
let host: HTMLDivElement;
beforeEach(() => { host = document.body.appendChild(document.createElement("div")); });
afterEach(() => { render(null, host); host.remove(); });
const noop = () => {};
const noFocus = () => null;
const baseSurface = { t, createThread: noop, panelView: { kind: "absent" } as const };

it.each(["header", "band"] as const)("qualifies the %s sheet to the admitted Thread and restores its opener", placement => {
  function AdmittedConversation() {
    const [requestedThread, setRequestedThread] = useState<string | undefined>("different-thread");
    const panel = useConversationPanel({ placement, admittedThread: "lead", requestedThread,
      open: () => setRequestedThread("lead"), close: () => setRequestedThread(undefined) });
    return <>
      <ConversationHeader title="Lead" label={t("thread.rowMenu")} entries={[]} phonePanelToggle={
        "opener" in panel && panel.opener.slot === "header" ? <PanelToggle t={t} opener={panel.opener} /> : undefined} />
      <ConversationInspectorFrame t={t} placement={placement} panelView={panel}
        panel={<div>Accepted panel content</div>} />
      <footer class="status"><ShellToggleSlot>{"opener" in panel && panel.opener.slot === "band" ? <PanelToggle t={t} opener={panel.opener} /> : null}</ShellToggleSlot></footer>
    </>;
  }
  act(() => render(<OverlayHost><AdmittedConversation /></OverlayHost>, host));
  const opener = host.querySelector<HTMLButtonElement>(placement === "header"
    ? "[data-conversation-header] .shell-toggle-panel" : ".status .shell-toggle-slot .shell-toggle-panel")!;
  expect(host.querySelectorAll(".shell-toggle-panel")).toHaveLength(1);
  expect(host.querySelector("dialog[open]")).toBeNull();
  expect(opener.getAttribute("aria-expanded")).toBe("false");
  for (const dismissal of ["close", "cancel"]) {
    act(() => opener.click());
    const sheet = host.querySelector<HTMLDialogElement>("dialog[open]")!;
    expect(sheet.textContent).toContain("Accepted panel content");
    expect(opener.getAttribute("aria-expanded")).toBe("true");
    const close = [...sheet.querySelectorAll("button")].find(button => buttonAccessibleName(button) === t("common.close"))!;
    act(() => {
      if (dismissal === "close") close.click();
      else sheet.dispatchEvent(new Event("cancel", { cancelable: true }));
    });
    expect(host.querySelector("dialog[open]")).toBeNull();
    expect(opener.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(opener);
  }
});

it.each(["dock", "header"] as const)("opens Instructions from the header menu (%s)", placement => {
  const accepted = details("lead", { title: "Lead" });
  const unexpected = () => { throw new Error("panel navigation must not use I/O"); };
  const model: Parameters<typeof ThreadSettingsPanel>[0]["model"] = {
    t: signal(t), lang: signal("en"), details: signal(accepted), connection: signal("connected"), config: { connectionKind: () => "http" },
    data: screenData({ owner: signal({ state: "connected", info: { instance_id: "selected", protocol_version: 95, capabilities: [] } }),
      capabilities: signal([]), pathBrowse: signal("available"), availability: signal("connected"), connection: signal("open"), threadRows: signal(new Map()) }),
    guideSources: { value: { rows: undefined, error: undefined }, watchPicker: unexpected }, ops: { browsePath: unexpected, setThreadSetting: unexpected },
  };
  function AdmittedConversation({ instance }: { instance: string }) {
    const [tab, setTab] = useState<import("../../../ui-core/src/model").RightPanelTab>("work");
    const [collapsed, setCollapsed] = useState(placement === "dock");
    const [requestedThread, setRequestedThread] = useState<string>();
    const [state, dispatch] = useReducer(transitionConversationSurface, {});
    const panel = useConversationPanel({ placement, admittedThread: "lead", requestedThread,
      open: () => setRequestedThread("lead"), close: () => setRequestedThread(undefined) });
    const { destination } = useThreadSettingsDestination({ instance, thread: "lead",
      tab, requestedDestination: state.destination, dispatch, panel, panelCollapsed: collapsed,
      setTab: next => { if (next === "work" || next === "thread") setTab(next); }, onExpandDockedPanel: () => setCollapsed(false) });
    return <>
      <ThreadHeader model={headerModel} actions={actions} fallback={() => null} settings={false} onSettings={noop}
        onList={noop} listButtonRef={noop} listFailure={undefined} onDelete={unexpected} onEditTags={unexpected} onMove={unexpected} />
      <ConversationInspectorFrame t={t} placement={placement} panelView={panel} panelCollapsed={collapsed}
        panel={<><PanelTabs label={t("panel.title")} items={[{ id: "work", label: t("threadSettings.appearance"), icon: "panel.information" },
          { id: "thread", label: t("threadSettings.tab"), icon: "panel.threadSettings" }]} selected={tab} onSelect={noop} />
          {tab === "thread" && !collapsed && <>
            <ThreadSettingsPanel model={model} details={accepted} saved={{...accepted, detail_revision: 0}} action={{threadId: accepted.thread_id, isCurrent: () => true, commit: () => {}}} destination={destination?.field === "instructions" ? undefined : destination} />
            <div ref={node => {
              if (!node || destination?.field !== "instructions" || destination.instance !== instance) return;
              node.querySelector<HTMLElement>('[data-setting-id="thread.instructions"]')?.focus({ preventScroll: true });
              destination.consume();
            }}><InstructionList model={{ t: model.t, ops: { layerFilePage: unexpected, threadContext: unexpected } }} instance="selected" thread="lead" rows={[]} confirmed directory={0} submit={unexpected} /></div>
          </>}</>} />
    </>;
  }
  const headerModel: Parameters<typeof ThreadHeader>[0]["model"] = {
    t: model.t, lang: model.lang, data: model.data, bandFeedback: signal(new BandFeedback()), selectedId: signal("lead"), controls: signal(threadControls({ threadId: "lead", summary: summary("lead", { title: "Lead" }), ownerId: undefined })),
    selectedRow: signal({ summary: summary("lead", { title: "Lead" }), status: undefined, category: undefined, depth: 0, childCount: 0,
      parentTitle: undefined, attention: undefined, awaiting: undefined }),
  };
  const actions: Parameters<typeof ThreadHeader>[0]["actions"] = { run: unexpected, scope: { key: 1, admit: unexpected } };
  const show = (scope: { instance?: string; thread?: string }, instance = "selected") => act(() => render(<OverlayHost>
    <ThreadInstructionsBinding scope={scope}><AdmittedConversation instance={instance} /></ThreadInstructionsBinding>
  </OverlayHost>, host));
  const openMenu = () => {
    const button = [...host.querySelectorAll("button")].find(node => buttonAccessibleName(node) === t("thread.rowMenu"))!;
    act(() => button.click());
    return [...host.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(node => node.textContent?.trim() === t("instructions.threadSettings"));
  };
  show({ instance: "selected" });
  expect(openMenu()).toBeUndefined();
  act(() => { host.querySelector('[role="menu"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  show({ instance: "selected", thread: "lead" }, "replacement");
  const replaced = openMenu()!;
  act(() => replaced.click());
  expect(host.querySelector("dialog[open]")).toBeNull();
  expect(host.textContent).not.toContain(t("instructions.title"));
  show({ instance: "selected", thread: "lead" });
  const item = openMenu()!;
  act(() => item.click());
  const area = placement === "header" ? host.querySelector("dialog[open]")! : host;
  expect(area.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()).toBe(t("threadSettings.tab"));
  const title = [...area.querySelectorAll("h2, h3")].find(node => node.textContent === t("instructions.title"));
  expect(title).toBeDefined();
  expect(document.activeElement?.contains(title!)).toBe(true);
});

/** A complete Work cut with n held messages, through the one Work projection. */
const workOf = (n: number) => threadWork({ read: { value: { items: Array.from({ length: n }, (_, i) => ({
  kind: "message", id: `held-${i}`, message_id: `held-${i}`, thread_id: "lead", state: "held", excerpt: `Held message ${i}` })) } },
  shells: new Map(), shellSummary: "Shell execution", connected: true });

it("updates one visible status and polite announcement as accepted activity completes", () => {
  const clock = signal(0);
  const show = (activity: "running" | "completed" | "waiting", interruptedByShutdown = false) => act(() => render(
    <ConversationSurfaceView {...baseSurface} admitted historyFallback="loading"
      status={<ConversationStatusView t={t} lang="en" activity={activity} status={activity === "completed" ? "idle" : activity} interruptedByShutdown={interruptedByShutdown}
        work={workOf(0)} clock={clock} />} />, host));
  const check = (expected: string) => {
    const statuses = host.querySelectorAll(".conversation-status");
    expect(statuses).toHaveLength(1);
    const status = statuses[0]!;
    const announcements = host.querySelectorAll('[data-conversation-announcement][role="status"][aria-live="polite"]');
    expect(announcements).toHaveLength(1);
    const announcement = announcements[0]!;
    const accepted = host.querySelector(".conversation-history-fallback")!;
    expect(accepted.contains(status) || accepted.contains(announcement)).toBe(false);
    expect(status.checkVisibility()).toBe(true);
    expect(status.hasAttribute("role")).toBe(false);
    // With nothing in the text slot, the state word is the slot's muted text (desktop only, by style), hidden
    // from assistive technology because the character already carries it as its accessible name (#547).
    const visible = status.cloneNode(true) as Element;
    visible.querySelectorAll(".tooltip-bubble").forEach(bubble => bubble.remove());
    expect(visible.textContent?.trim()).toBe(expected);
    const word = status.querySelector("[data-state-word]")!;
    expect(word.textContent).toBe(expected);
    expect(word.hasAttribute("data-muted")).toBe(true);
    expect(word.getAttribute("aria-hidden")).toBe("true");
    expect(status.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe(expected);
    expect(announcement.textContent?.trim()).toBe(expected);
    return { status, announcement, accepted };
  };
  show("running");
  const running = check(activityLabel("en", "running"));
  show("completed");
  const completed = check(statusLabel(t, "idle"));
  expect(completed.status).toBe(running.status);
  expect(completed.announcement).toBe(running.announcement);
  expect(completed.accepted).toBe(running.accepted);
  show("completed", true);
  expect(completed.status.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe(t("core.runInterrupted"));
  expect(completed.announcement.textContent).toContain(statusLabel(t, "idle"));
  expect(completed.announcement.textContent).toContain(t("core.runInterrupted"));
  show("waiting", true);
  expect(completed.status.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe(t("core.runInterrupted"));
  expect(completed.status.querySelector("[data-character]")?.getAttribute("data-character")).toBe("thinking");
  expect(completed.announcement.textContent).toContain(statusLabel(t, "waiting"));
  expect(completed.announcement.textContent).toContain(t("core.runInterrupted"));
});

it("keeps the status row, held row and composer in place for 0 or N held messages and a recovery wait (#539)", () => {
  const ja = translator("ja");
  const clock = signal(0);
  const open = vi.fn();
  const held = workOf;
  const show = (work: ReturnType<typeof held>, recovery = false) => act(() => render(
    <ConversationSurfaceView {...baseSurface} t={ja} admitted historyFallback="loading"
      status={<ConversationStatusView t={ja} lang="ja" activity={recovery ? "recovery" : "tools"} status={recovery ? "error" : "running"} interruptedByShutdown={false}
        work={work} clock={clock}
        recovery={recovery ? { reason: "provider: connection interrupted", actions: { list: [{ key: "retry", label: "retry", icon: "action.retry", variant: "retry", run: () => {} }], menuLabel: "More" }, open } : undefined} />}
      held={<ConversationHeldView t={ja} lang="ja" work={work} open={open} send={{ kind: "none" }} />}
      composer={<textarea />} />, host));
  const chrome = () => [...host.querySelector(".conversation-column-chrome")!.children].filter(node => !node.matches(".conversation-announcement, .tooltip-bubble"));
  show(held(0));
  const rows = chrome();
  expect(rows.map(node => node.getAttribute("data-conversation-row") ?? node.className)).toEqual(["status", "conversation-pending-region", "dock"]);
  const heldRow = host.querySelector<HTMLButtonElement>('[data-conversation-row="held"]')!;
  expect(heldRow.querySelector("[data-status-description]")?.textContent).toBe("保留なし");
  expect(heldRow.querySelector("[data-stable-value=count]")?.textContent).toBe("0");
  expect(heldRow.querySelector("[data-character]")?.getAttribute("data-character")).toBe("neutral");
  const character = heldRow.querySelector(".character-status");
  for (const [work, recovery] of [[held(3), false], [held(1), false], [held(0), true], [held(3), true], [held(0), false]] as const) {
    show(work, recovery);
    expect(chrome()).toEqual(rows);
    expect(heldRow.querySelector(".character-status")).toBe(character);
  }
  show(held(3));
  expect(heldRow.querySelector("[data-status-description]")?.textContent).toBe("Held message 2");
  expect(heldRow.querySelector("[data-stable-value=count]")?.textContent).toBe("3");
  expect(heldRow.querySelector("[data-character]")?.getAttribute("data-character")).toBe("thinking");
  expect(heldRow.querySelector("[data-running]")).toBeNull();
  act(() => heldRow.click());
  expect(open).toHaveBeenCalledTimes(1);
  show(held(0), true);
  const status = host.querySelector('[data-conversation-row="status"]')!;
  expect(status.querySelector("[data-status-description]")?.textContent).toBe("provider: connection interrupted");
  expect(status.querySelector("[data-character]")?.getAttribute("data-tone")).toBe("bad");
  act(() => status.querySelector<HTMLButtonElement>(`button[aria-label="${ja("status.recovery")}"]`)!.click());
  expect(open).toHaveBeenCalledTimes(2);
});

/** The trailing open lane (#569): its element class, lane mark and the open glyph count inside it; undefined when the row has no open control. */
const openLane = (row: Element) => {
  const lane = row.querySelector(":scope > [data-row-lane=open]");
  return lane ? [lane.className, lane.getAttribute("data-row-lane"), lane.querySelectorAll("svg").length, lane.parentElement === row] : undefined;
};

/** The leading lane of a footer row: the element path to the character and to the text, from the row root. */
const lanes = (row: Element) => {
  const [lead, text] = [...row.children];
  return {
    lead: lead ? [lead.className, lead.getAttribute("data-row-lane"), lead.querySelectorAll(".conversation-line-character").length] : undefined,
    text: text ? [text.className, text.getAttribute("data-row-lane"), text.querySelectorAll("[data-status-description]").length] : undefined,
    gutterOwner: row.closest(".conversation-column-chrome")?.className,
  };
};

it("takes an unconfirmed send into the held row in place, with the status row's leading lane (#547)", () => {
  const clock = signal(0);
  const open = vi.fn(), discard = vi.fn();
  const work = workOf(0);
  const show = (unconfirmed: boolean, recovery = false) => act(() => render(
    <ConversationSurfaceView {...baseSurface} admitted historyFallback="loading"
      status={<ConversationStatusView t={t} lang="en" activity={recovery ? "recovery" : "idle"} status={recovery ? "error" : "idle"} interruptedByShutdown={false}
        work={work} clock={clock} recovery={recovery ? { reason: "provider: connection interrupted", actions: { list: [{ key: "retry", label: "retry", icon: "action.retry", variant: "retry", run: () => {} }], menuLabel: "More" }, open } : undefined} />}
      held={<ConversationHeldView t={t} lang="en" work={work} open={open}
        send={ownSendRow(unconfirmed ? { thread: "lead", instance: "i1", operationId: "epoch-1:op", place: "tail", text: "Please also check the Windows build", kind: "files", state: "unconfirmed" } : undefined, "lead")}
        unconfirmedActions={{ list: [{ key: "discard", label: t("composer.discard"), icon: "action.delete", variant: "ghost", destructive: true, run: discard }], menuLabel: t("nav.more") }} />}
      composer={<textarea />} />, host));
  const chrome = () => [...host.querySelector(".conversation-column-chrome")!.children].filter(node => !node.matches(".conversation-announcement, .tooltip-bubble"))
    .map(node => node.getAttribute("data-conversation-row") ?? node.className);
  const row = (kind: string) => host.querySelector(`[data-conversation-row="${kind}"]`)!;
  show(false);
  expect(chrome()).toEqual(["status", "conversation-pending-region", "dock"]);
  // The plain held row is the whole-row button; the status row is the action variant. Same lanes, same gutter owner.
  expect(row("held").getAttribute("data-row-variant")).toBe("whole");
  expect(row("status").getAttribute("data-row-variant")).toBe("action");
  expect(lanes(row("held"))).toEqual(lanes(row("status")));
  // The whole-row variant's bare glyph sits in the same trailing lane element as the action variant's open button.
  expect(openLane(row("held"))).toEqual(["conversation-line-open", "open", 1, true]);
  for (const recovery of [false, true]) {
    show(true, recovery);
    expect(chrome()).toEqual(["status", "conversation-pending-region", "dock"]);
    const held = row("held");
    expect(held.getAttribute("data-row-variant")).toBe("action");
    expect(lanes(held)).toEqual(lanes(row("status")));
    expect(lanes(held).lead).toEqual(["conversation-line-lead", "lead", 1]);
    expect(openLane(held)).toEqual(["conversation-line-open", "open", 1, true]);
    if (recovery) expect(openLane(row("status"))).toEqual(openLane(held));
    expect(lanes(held).text).toEqual(["conversation-status-run", "text", 1]);
    expect(held.querySelector("[data-status-description]")?.textContent).toBe("Please also check the Windows build");
    expect(held.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe(t("composer.pending.unconfirmed"));
    expect(held.querySelector("[data-character]")?.getAttribute("data-character")).toBe("error");
    expect(held.querySelector(".conversation-line-actions")?.textContent).toBe(t("composer.discard"));
    act(() => held.querySelector<HTMLButtonElement>(`button[aria-label="${t("work.pending")}"]`)!.click());
  }
  expect(open).toHaveBeenCalledTimes(2);
  act(() => row("held").querySelector<HTMLButtonElement>(".conversation-line-actions button")!.click());
  expect(discard).toHaveBeenCalledOnce();
  show(false);
  expect(row("held").getAttribute("data-row-variant")).toBe("whole");
});

it("maps every send state through the one own-send projection, as Rescue's held row does (#558 test 12)", () => {
  const work = workOf(0);
  for (const state of OWN_SEND_STATES) {
    const send = ownSendRow(state, OWN_SEND_THREAD);
    act(() => render(<ConversationHeldView t={t} lang="en" work={work} open={noop} send={send} />, host));
    expect(heldRowOwnSend(host.querySelector('[data-conversation-row="held"]')!, t("composer.pending.unconfirmed"))).toEqual(shownOwnSend(send));
  }
});

it.each([0, 1])("#642 own Pending text does not borrow a Work state word (%s Work rows)", count => {
  const open = vi.fn();
  act(() => render(<ConversationHeldView t={t} lang="en" work={workOf(count)} open={open} send={{ kind: "none" }} ownText="My full message" />, host));
  const held = host.querySelector('[data-conversation-row="held"]')!;
  expect(held.querySelector('[data-status-description]')?.textContent).toBe("My full message");
  expect(held.querySelector('[data-state-word]')).toBeNull();
  expect(held.querySelector('[data-count-slot]')?.textContent ?? held.textContent).toContain(String(count));
  act(() => (held.querySelector('button') ?? held as HTMLElement).click());
  expect(open).toHaveBeenCalledOnce();
});

it("renders the History fallback in the History viewport, never in the chrome (#547)", () => {
  for (const kind of ["loading", "unsupported"] as const) {
    act(() => render(<ConversationSurfaceView {...baseSurface} admitted historyFallback={kind}
      status={<div data-conversation-row="status" />} held={<div data-conversation-row="held" />} composer={<textarea />} />, host));
    const convo = host.querySelector(".convo")!;
    const fallback = convo.querySelector(".conversation-history-fallback")!;
    const chrome = convo.querySelector(".conversation-column-chrome")!;
    expect(fallback.closest(".conversation-column-chrome")).toBeNull();
    expect(fallback.compareDocumentPosition(chrome) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([...host.querySelector(".conversation-column-chrome")!.children].map(node => node.getAttribute("data-conversation-row") ?? node.className))
      .toEqual(["status", "held", "dock"]);
    expect(fallback.textContent || fallback.querySelector(`[aria-label="${t("convo.loading")}"]`)).toBeTruthy();
  }
});

it("renders no selection, loading, and unsupported History without a fallback reader", () => {
  const createThread = vi.fn();
  act(() => render(<ConversationSurfaceView {...baseSurface} admitted={false} createThread={createThread} status={null}
    composer={<textarea />} />, host));
  expect(host.querySelector(".dock")).toBeNull();
  expect(host.textContent).toContain(t("convo.noThread"));
  act(() => host.querySelector("button")?.click());
  expect(createThread).toHaveBeenCalledOnce();
  const showHistory = (history: ConversationHistoryInput) => act(() => render(<ConversationHistoryView t={t} history={history} />, host));
  showHistory({ kind: "loading" });
  expect(host.querySelector("[data-accepted-item]")).toBeNull();
  expect(host.querySelector(`[aria-label="${t("convo.loading")}"]`)).not.toBeNull();
  showHistory({ kind: "unsupported" });
  expect(host.querySelector("[data-accepted-item]")).toBeNull();
  expect(host.textContent).toContain(t("convo.unsupportedOwner"));
});

// Studio #633: the status row carries only the admitted Thread's facts, so it mounts with the held row and the composer.
it("mounts the status row only for an admitted Thread", () => {
  const rows = () => [...host.querySelectorAll("[data-conversation-row]")].map(row => row.getAttribute("data-conversation-row"));
  const surface = (admitted: boolean, openError?: string) => act(() => render(<ConversationSurfaceView {...baseSurface} admitted={admitted} openError={openError}
    status={<div data-conversation-row="status" />} held={<div data-conversation-row="held" />} composer={<textarea />} />, host));
  surface(false);
  expect(host.textContent).toContain(t("convo.noThread"));
  expect(rows()).toEqual([]);
  surface(true, "Thread belongs to a different owner context");
  expect(host.textContent).toContain(t("convo.openFailed"));
  expect(rows()).toEqual([]);
  surface(true);
  expect(rows()).toEqual(["status", "held"]);
});

it("keeps the same status row in place when another open Thread is chosen", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], configure(db) {
    db.threads = { lead: summary("lead", { title: "Lead" }), child: summary("child", { title: "Child" }) };
    db.details.lead = details("lead", { title: "Lead" });
    db.details.child = details("child", { title: "Child" });
  } });
  const View = () => <FixtureConversation model={f.model} panelView={useConversationPanel({ placement: "dock", admittedThread: f.model.binding.value?.handle?.threadId,
    requestedThread: undefined, open: noop, close: noop })} />;
  const status = () => host.querySelectorAll<HTMLElement>('[data-conversation-row="status"]');
  try {
    await act(async () => { drawMounted(<OverlayHost><View /></OverlayHost>, host); await settle(f.t, f.db); });
    expect(f.model.binding.value?.handle?.threadId).toBe("lead");
    expect(status()).toHaveLength(1);
    const row = status()[0]!;
    await act(async () => { f.model.openThread("child"); await settle(f.t, f.db); });
    expect(f.model.binding.value?.handle?.threadId).toBe("child");
    expect(status()).toHaveLength(1);
    expect(status()[0]).toBe(row);
  } finally { act(() => drawMounted(null, host)); f.model.dispose(); f.data.stop(); }
});

it("shows the destination's saved History without a previous Thread's live text or a scope diagnostic", async ({ onTestFailed }) => {
  let waitingFor: string | undefined;
  onTestFailed(() => {
    if (waitingFor) throw new Error(`Missing outcome: ${waitingFor}.`);
  });
  const f = await fixtureConversation({ nodes: [{ node_id: "lead-message", kind: "user", excerpt: "Source saved message" }], ownerResponds: () => true });
  const shown = async (outcome: string, message: string, without?: string) => {
    waitingFor = outcome;
    const publication = domPublication(host, () => host.textContent?.includes(message) === true
      && (without === undefined || !host.textContent.includes(without)));
    try { await publication.promise; } finally { publication.dispose(); }
    waitingFor = undefined;
  };
  try {
    f.db.details.child = details("child", { title: "Destination Thread" });
    const tailText = "Destination latest message", olderText = "Destination older message";
    f.db.history.child = Array.from({ length: 3 * WINDOW_NODES }, (_, ordinal) => ({
      node_id: `child-${ordinal}`, kind: "user", excerpt: ordinal === 0 ? olderText
        : ordinal === 3 * WINDOW_NODES - 1 ? tailText : `Saved message ${ordinal}`,
    }));
    act(() => render(<CurrentSavedView fixture={f} />, host));
    await shown("source saved History appears", "Source saved message");
    act(() => f.t.push({ t: "live", thread_id: "lead", attempt_id: "lead-live", gap: false,
      deltas: [{ offset: 0, reasoning: false, text: "Source live text" }] }));
    await shown("source live text appears", "Source live text");

    const destination = f.t.request("history.window", call => (call.args as { thread_id: string }).thread_id === "child");
    act(() => f.model.openThread("child"));
    const deliver = async (request: typeof destination, page: string) => {
      waitingFor = `destination History ${page} request is sent and answered`;
      const call = await request;
      const reply = f.db.answer(call);
      if (!reply.ok) throw new Error(`Destination History fixture failed: ${reply.code}`);
      act(() => f.t.ok(call.id, reply.result));
      waitingFor = undefined;
    };
    await deliver(destination, "tail");
    await shown("destination tail History appears", tailText);
    const reader = f.model.binding.value?.longReader.value!;
    for (const ordinal of [WINDOW_NODES, 0]) {
      const earlier = f.t.request("history.window", call => {
        const args = call.args as { thread_id: string; ordinal?: number };
        return args.thread_id === "child" && args.ordinal === ordinal;
      });
      act(() => reader.requestOlder());
      const page = ordinal === 0 ? "oldest page" : "middle page";
      await deliver(earlier, page);
      await shown(`destination History ${page} appears`, ordinal === 0 ? olderText : `Saved message ${ordinal}`);
    }
    // Navigate to the oldest loaded page and let the normal budget evict the cold tail.
    act(() => {
      reader.view(0, 1, false);
      const budget = f.data.retainedBudget;
      budget.setLimit(budget.usage.peek().pinned);
    });
    await shown("destination oldest text remains and tail text disappears after eviction", olderText, tailText);
    expect(host.textContent).not.toContain("Source live text");
    expect(host.textContent).not.toContain("scope-qualification-rejected");
    expect(host.textContent).not.toContain("CLIENT:");
  } finally { act(() => render(null, host)); f.model.dispose(); f.data.stop(); }
});

it.each([
  { turn: undefined, canStop: false, reason: "composer.stopIdle" },
  { turn: "turn-1", canStop: true, reason: undefined },
  { turn: "turn-1", canStop: false, reason: "composer.stopUnavailable" },
] as const)("renders the simple Composer from admitted turn facts: $reason", async ({ turn, canStop, reason }) => {
  const stopModel = vi.fn();
  const sendModel = vi.fn(async () => true);
  let typed = "";
  const draw = () => render(<ConversationComposerView attachmentOwner t={t} turn={turn} allowStop canStop={canStop} stopModel={stopModel}
    draft={{ text: typed, images: [] }} hasTarget connected ownSendBlocked={false}
    corePicker={noFocus} pick={noop} remove={noop} removePath={noop} read={() => typed} update={text => { typed = text; draw(); }}
    admission={() => "ready"} onSend={sendModel} />, host);
  act(draw);
  const entry = host.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${t("composer.label")}"]`)!;
  const button = (name: string) => [...host.querySelectorAll("button")].find(node => buttonAccessibleName(node) === name)!;
  const stop = button(t("composer.stop"));
  expect(stop.getAttribute("aria-disabled")).toBe(reason ? "true" : null);
  if (reason) expect(document.getElementById(stop.getAttribute("aria-describedby")!)?.textContent).toBe(t(reason));
  act(() => stop.click());
  if (reason) expect(stopModel).not.toHaveBeenCalled();
  else expect(stopModel).toHaveBeenCalledExactlyOnceWith(turn);
  act(() => {
    entry.value = "Message for the model";
    entry.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => button(t("composer.send")).click());
  expect(sendModel).toHaveBeenCalledExactlyOnceWith("Message for the model");
});

it("retains the newer destination across a stale consume and retires it on scope change", () => {
  const a = { thread: "a", field: "connection", consume: noop } as const;
  const b = { thread: "a", field: "connection", consume: noop } as const;
  let state = transitionConversationSurface({}, { type: "destination", destination: a });
  state = transitionConversationSurface(state, { type: "destination", destination: b });
  const current = { thread: "a", tab: "thread" } as const;
  const switchedThread = { thread: "b", tab: "thread" } as const;
  const switchedTab = { thread: "a", tab: "work" } as const;
  const switchedOwner = { ...current, instance: "replacement" };
  state = transitionConversationSurface(state, { type: "consume", destination: a });
  expect(qualifiedSettingsDestination(state.destination, current)).toBe(b);
  expect(transitionConversationSurface(state, { type: "consume", destination: b }).destination).toBeUndefined();
  for (const scope of [switchedThread, switchedTab, switchedOwner]) {
    expect(qualifiedSettingsDestination(state.destination, scope)).toBeUndefined();
    expect(transitionConversationSurface(state, { type: "scope", ...scope }).destination).toBeUndefined();
  }
  expect(transitionConversationSurface(state, { type: "scope", ...current }).destination).toBe(b);
});

it("retires only the destination on scope change, and clears the captured confirmation when dismissed", () => {
  const destination = { thread: "a", field: "connection", consume: noop } as const;
  let state = transitionConversationSurface({}, { type: "destination", destination });
  state = transitionConversationSurface(state, { type: "sheet-label", label: "Activity" });
  const target = { executionId: "shell-1", command: "echo ready" };
  state = transitionConversationSurface(state, { type: "shell-stop", target });
  state = transitionConversationSurface(state, { type: "scope", thread: "b", tab: "thread" });
  expect(state.destination).toBeUndefined();
  expect(state.sheetLabel).toBe("Activity");
  expect(state.shellStop).toBe(target);
  expect(transitionConversationSurface(state, { type: "shell-stop", target: undefined }).shellStop).toBeUndefined();
});

// Studio 592: a mounted Work group registers once per mounted key, like an ordinary row. A render that changes
// nothing must not register it again: a new registration observes again, and a new observation always delivers.
it("does not register a mounted Work group again when the conversation renders without a change", async () => {
  const { model, data } = await fixtureConversation({ nodes: [{ node_id: "work-node", kind: "assistant_response",
    selection: { ordinal: 0 }, items: [{ kind: "tool_call", item_identity: "call", execution_ids: ["shell-1"] }] }] });
  try {
    const snapshot = model.binding.value!.longReader.value!.acceptedView.current;
    const plan = snapshot.displayPlan!;
    const registered: (string | null)[] = [];
    let cut: ViewportCut | undefined;
    const planner = new ViewportPlanner();
    const viewport = { planner, scope: plan.capability, publication: snapshot, fallback: 40, focusedKey: undefined, playingKey: undefined,
      commit: (mounted?: { cut: ViewportCut }) => { cut = mounted?.cut ?? cut; },
      mount: (key: string, element: HTMLElement | null) => { if (key.startsWith("heading:")) registered.push(element && key); } };
    act(() => render(<conversationViewport.Provider value={viewport}>
      <SavedConversationItems model={model} snapshot={snapshot} nodes={snapshot.rows} displayPlan={plan} />
    </conversationViewport.Provider>, host));
    expect(registered.at(-1)).toMatch(/^heading:/);
    const sample = { scrollTop: 0, scrollHeight: 100, clientHeight: 100 };
    act(() => { planner.accept(cut!, { observation: { kind: "native", sample } }); });
    const first = registered.length;
    // Each publication renders the items again with the same slots.
    act(() => planner.submit("detach"));
    act(() => planner.submit("jump"));
    expect(registered).toHaveLength(first);
  } finally {
    render(null, host);
    model.dispose();
    data.stop();
  }
});

it("keeps the row that plays and the focused row mounted outside the window, each at its place", async () => {
  const { model, data } = await fixtureConversation({ nodes: Array.from({ length: 30 }, (_, ordinal) => ({ node_id: `n${ordinal}`, kind: "user",
    text: `Message ${ordinal}`, selection: { ordinal } })) });
  try {
    const snapshot = model.binding.value!.longReader.value!.acceptedView.current;
    const planner = new ViewportPlanner();
    let cut: ViewportCut | undefined;
    const rows = () => [...host.querySelectorAll<HTMLElement>("[data-viewport-key]")].map(row => row.dataset.viewportKey!);
    const show = (focusedKey: string | undefined, playingKey: string | undefined) => act(() => render(<conversationViewport.Provider value={{ planner,
      scope: snapshot.displayPlan!.capability, publication: snapshot, fallback: 40, focusedKey, playingKey,
      commit: mounted => { cut = mounted?.cut ?? cut; }, mount: noop }}>
      <SavedConversationItems model={model} snapshot={snapshot} nodes={snapshot.rows} displayPlan={snapshot.displayPlan!} />
    </conversationViewport.Provider>, host));
    show(undefined, undefined);
    // The conversation stands at its end, so its first rows are outside.
    act(() => { planner.accept(cut!, { observation: { kind: "native", sample: { scrollTop: 1100, scrollHeight: 1200, clientHeight: 100 } } }); });
    const keys = cut!.keys, seen = rows();
    const [focused, playing] = [keys[0]!, keys[3]!];
    expect(seen).not.toContain(playing);
    show(focused, playing);
    expect(rows()).toEqual([focused, playing, ...seen]);
    show(undefined, undefined);
    expect(rows()).toEqual(seen);
  } finally {
    render(null, host);
    model.dispose();
    data.stop();
  }
});

it("keeps an unresolved Work member from opening the windowed group until the user opens it", async () => {
  const { model, data } = await fixtureConversation({ nodes: [{ node_id: "work-node", kind: "assistant_response",
    selection: { ordinal: 0 }, items: [{ kind: "tool_call", item_identity: "call", execution_ids: ["shell-1"] }] }] });
  try {
    const snapshot = model.binding.value!.longReader.value!.acceptedView.current;
    const accepted = snapshot.displayPlan!;
    const group = accepted.workGroups[0]!;
    const plan = { ...accepted, workGroups: [{ ...group, memberKeys: [...group.memberKeys, "unresolved-member"] }] };
    act(() => render(<conversationViewport.Provider value={{ planner: new ViewportPlanner(), scope: accepted.capability, publication: snapshot,
      fallback: 40, focusedKey: undefined, playingKey: undefined, commit: noop, mount: noop }}>
      <SavedConversationItems model={model} snapshot={snapshot} nodes={snapshot.rows} displayPlan={plan} />
    </conversationViewport.Provider>, host));
    const heading = () => host.querySelector<HTMLDetailsElement>("details[data-windowed-work]")!;
    const rows = () => [...host.querySelectorAll("[data-work-item-key]")].map(row => row.getAttribute("data-work-item-key"));
    expect(heading().open).toBe(false);
    expect(rows()).toEqual([]);
    const toggle = (open: boolean) => act(() => {
      heading().open = open;
      heading().dispatchEvent(new Event("toggle"));
    });
    toggle(true);
    expect(heading().open).toBe(true);
    expect(rows()).toEqual(group.memberKeys);
    expect(heading().querySelector('[data-execution-unresolved]')).not.toBeNull();
    toggle(false);
    expect(heading().open).toBe(false);
    expect(rows()).toEqual([]);
  } finally {
    render(null, host);
    model.dispose();
    data.stop();
  }
});

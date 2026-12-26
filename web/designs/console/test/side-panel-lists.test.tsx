import { countFact } from "../system/components/StableValue";
// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { Section } from "../system/section/Section";
import { expectSectionAnatomy } from "./fixtures/section-invariant";
import { canRestorePanelFocus, panelPage, transitionSidePanel } from "../screens/side-panel-state";

const t = translator("en");

it.each([
  { state: "loading", status: "common.loading" },
  { state: "failed", status: "section.readFailed" },
  { state: "unavailable", status: "common.notReadable" },
  { state: "sign-in-needed", status: "owners.signIn" },
  { state: "empty", empty: true },
  { state: "stale", status: "activity.refreshFailed" },
  { state: "ready", partial: true },
] as const)("renders Work state $state without inventing a count or empty label", scenario => {
  const host = document.createElement("div");
  try {
    act(() => render(<Section t={t} subject="work"
      spec={{ title: t("panel.tab.work"), state: scenario.state, rows: [],
        count: "partial" in scenario ? countFact(0, false) : undefined }} />, host));
    expectSectionAnatomy(host, 1);
    expect(host.querySelector('[data-section-slot="status"]')?.textContent).toBe(scenario.status ? t(scenario.status) : undefined);
    expect(host.querySelector('[data-section-slot="empty"]')?.textContent).toBe("empty" in scenario ? t("panel.emptyList") : undefined);
    expect(host.querySelector('.sect-count')?.getAttribute('title')).toBe("partial" in scenario ? "0+" : null);
  } finally { act(() => render(null, host)); }
});

it.each(["owed_by", "asked_by"] as const)("shows one muted line for empty %s", side => {
  const host = document.createElement("div");
  const owed = side === "owed_by";
  try {
    act(() => render(<Section t={t} subject={side} spec={{ title: t(owed ? "panel.heading.reply_needed" : "panel.heading.awaiting_reply"),
      state: "empty", count: countFact(0), rows: [] }} />, host));
    expectSectionAnatomy(host, 1);
    expect([...host.querySelectorAll("section p")].map(line => line.textContent)).toEqual([t("panel.emptyList")]);
  } finally { act(() => render(null, host)); }
});

it("uses the canonical unknown sender without substituting the missing body label", () => {
  const host = document.createElement("div");
  try {
    act(() => render(<Section t={t} subject="owed_by" spec={{ title: t("panel.heading.reply_needed"), state: "ready", rows: [{
      family: "list", id: "asked-child", title: "Exact saved question", mark: { kind: "icon", icon: "panel.reply_needed" },
      target: { kind: "none" }, line2: { left: { kind: "speaker", speaker: { kind: "unknown", model: false }, waitingOnOwnAsk: false } },
    }] }} />, host));
    expectSectionAnatomy(host, 1);
    const row = host.querySelector('[data-panel-row-id="asked-child"]');
    expect(row?.textContent).toContain(t("convo.unknownSender"));
    expect(row?.textContent).toContain("Exact saved question");
    expect(row?.textContent).not.toContain(t("work.textUnavailable"));
  } finally { act(() => render(null, host)); }
});

it("keeps focus return tied to the live tab and its closed detail", () => {
  const target = { id: "shell-running", kind: "step", activityRowOnPhone: true };
  expect(transitionSidePanel({ type: "select", tab: "thread" }, "work", target, false)).toEqual({ kind: "select", tab: "thread" });
  expect(transitionSidePanel({ type: "back" }, "work", target, false)).toEqual({ kind: "close", focus: { tab: "work" } });
  const effect = transitionSidePanel({ type: "back" }, "work", target, true);
  expect(effect).toEqual({ kind: "close", focus: { tab: "work", rowId: "shell-running" } });
  if (effect.kind !== "close") throw new Error("expected Back effect");
  expect(canRestorePanelFocus(effect.focus, "work", undefined, false)).toBe(true);
  expect(canRestorePanelFocus(effect.focus, "thread", undefined, false)).toBe(false);
  expect(canRestorePanelFocus(effect.focus, "work", target, false)).toBe(false);
  expect(canRestorePanelFocus(effect.focus, "work", undefined, true)).toBe(false);
  expect(panelPage("work", "work", target, false)).toEqual({ active: true, drilledIn: true, hidden: false });
  expect(panelPage("thread", "work", target, false)).toEqual({ active: false, drilledIn: false, hidden: true });
});

// Studio issue 558, fact #3: a child whose question is outside the loaded human page is still awaiting.
it("shows a Direct child’s accepted activity and waiting count independently", async () => {
  const { fixtureModel } = await import("../../../ui-core/test/fixture");
  const { pendingReply, settle, summary } = await import("../../../data/test/harness");
  const { ConversationInspectorParts } = await import("../screens/Conversation");
  const { HUMAN_PAGE_LIMIT } = await import("../../../data/src/human-inbox");
  const f = await fixtureModel({ route: "conversation", threadId: "lead", realPending: true, configure(db) {
    db.threads.lead = summary("lead", { title: "Lead", has_children: true });
    db.threads.child = summary("child", { title: "Child", parent_thread_id: "lead", activity: "recovery", awaiting_named_count: 1 });
    db.threads.quiet = summary("quiet", { title: "Quiet", parent_thread_id: "lead" });
    // The first human page is full of the lead's questions; the child's question is on page 2.
    db.replies = [...Array.from({ length: HUMAN_PAGE_LIMIT }, (_, i) => pendingReply(`lead-${i}`, "lead", { kind: "name", name: "human" }, `Lead ${i}`)),
      pendingReply("child-q", "child", { kind: "name", name: "human" }, "Child question")];
  } });
  const host = document.createElement("div");
  const runtime = { model: f.model, visible: true, shown: true, jumpQueued() { return false; }, artifactPlatform: undefined, disclosure: { kind: "info" as const, key: 1 } };
  const mark = (id: string) => host.querySelector(`[data-panel-row-id="${id}"] [data-status]`)?.getAttribute("data-status");
  try {
    f.model.pending.observe?.();
    act(() => render(<ConversationInspectorParts context={f.data.threadContext("lead")} sections={["direct-children"]} runtime={runtime} />, host));
    await act(async () => { await settle(f.t, f.db); });
    expect(f.model.pending.items.value).toHaveLength(HUMAN_PAGE_LIMIT);
    expect(f.model.pending.items.value.some(item => item.threadId === "child")).toBe(false);
    const sidebar = (id: string) => f.model.sidebarRow(f.data.threadRows.value.get(id)!).category?.mark;
    expect(mark("child")).toBe("error");
    const link = host.querySelector('[data-panel-row-id="child"] a')!;
    expect(link.textContent).toContain(f.model.t.value("status.recovery"));
    expect(host.querySelector('[data-panel-row-id="child"] [data-count-badge]')?.textContent).toBe("1");
    expect(host.querySelector(`[id="${link.getAttribute("aria-describedby")}"]`)?.textContent).toBe(f.model.t.value("sidebar.childrenAwaiting", { n: 1 }));
    expect(mark("child")).toBe(sidebar("child"));
    expect(mark("quiet")).toBe(sidebar("quiet"));
    expect(host.querySelector('[data-panel-row-id="quiet"]')?.closest("[data-section-body]")?.hasAttribute("data-disclosure-only")).toBe(false);
  } finally { act(() => render(null, host)); f.model.dispose(); f.data.stop(); }
});

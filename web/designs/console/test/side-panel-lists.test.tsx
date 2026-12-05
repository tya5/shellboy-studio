// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { SidePanelReplyRow, SidePanelReplySection, SidePanelWorkSection, workListSections } from "../screens/SidePanelLists";
import { canRestorePanelFocus, panelPage, transitionSidePanel } from "../screens/side-panel-state";

const t = translator("en");

it("renders Running and Pending loading, absent failure, accepted empty, retained failure and bounded empty", () => {
  const host = document.createElement("div");
  const none = t("schedule.none");
  const loading = t("common.loading");
  const refresh = t("activity.refreshFailed");
  const refusal = { message: "first status refusal" };
  const readError = t("common.readError", refusal);
  const cases = [
    { name: "loading", resource: { value: undefined, loading: true }, status: { running: loading, pending: loading } },
    { name: "initial refusal", resource: { value: undefined, loading: false, error: refusal }, status: { running: readError, pending: readError } },
    { name: "disconnected without a snapshot", disconnected: true, status: { pending: t("activity.listReadFailed") } },
    { name: "accepted empty", resource: { value: [], loading: false }, empty: true },
    { name: "refreshing accepted empty", resource: { value: [], loading: true }, empty: true },
    { name: "retained empty after a refusal", resource: { value: [], loading: false, error: refusal }, empty: true, status: { running: refresh } },
    { name: "bounded empty", resource: { value: [], loading: false }, partial: true },
  ];
  try {
    for (const { name, resource, status, disconnected = false, empty = false, partial = false } of cases) {
      act(() => render(<>{workListSections.map(section => <SidePanelWorkSection key={section.key} section={section} rows={[]}
        resource={resource} disconnected={disconnected} partial={partial} t={t} />)}</>, host));
      for (const [key, label] of [["running", "work.running"], ["pending", "panel.pending"]] as const) {
        const where = `${name}: ${key}`;
        const heading = [...host.querySelectorAll("h3")].find(node => node.textContent?.startsWith(t(label)));
        const section = heading?.closest("section");
        expect(section, where).toBeTruthy();
        expect(section?.querySelector('[role="status"]')?.textContent, where).toBe(status?.[key]);
        expect(section?.textContent?.includes(none), where).toBe(empty);
        expect(heading?.textContent?.includes("0+"), where).toBe(partial);
      }
    }
  } finally { act(() => render(null, host)); }
});

it.each(["owed_by", "asked_by"] as const)("shows the compact title and body for empty %s", side => {
  const host = document.createElement("div");
  const owed = side === "owed_by";
  try {
    act(() => render(<SidePanelReplySection side={side} count={{ count: 0, exact: true }}
      resource={{ value: [], loading: false }} disconnected={false} t={t}>{null}</SidePanelReplySection>, host));
    const empty = host.querySelector(".empty-compact");
    expect(empty?.querySelector("svg.icon-small")?.getAttribute("aria-hidden")).toBe("true");
    expect(empty?.querySelector(".empty-compact-what")?.textContent).toBe(t(owed ? "panel.empty.owed" : "panel.empty.asked"));
    expect(empty?.querySelector(".empty-compact-how")?.textContent).toBe(t(owed ? "panel.empty.owedBody" : "panel.empty.askedBody"));
  } finally { act(() => render(null, host)); }
});

it("uses the canonical unknown sender without substituting the missing body label", () => {
  const host = document.createElement("div");
  try {
    act(() => render(<SidePanelReplyRow speaker={{ kind: "unknown", model: false }} side="owed_by" t={t} onSelect={() => {}} reply={{
      message_id: "asked-child", created_at: "2026-01-01T00:00:00Z", asked_by: null, sender: { kind: "unknown" },
      recipient: { kind: "thread", thread_id: "lead" }, excerpt: "Exact saved question",
    }} />, host));
    const row = host.querySelector('[data-panel-row-id="asked-child"]');
    expect(row?.textContent).toContain(t("convo.unknownSender"));
    expect(row?.textContent).toContain("Exact saved question");
    expect(row?.textContent).not.toContain(t("work.textUnavailable"));
  } finally { act(() => render(null, host)); }
});

it("keeps focus return tied to the live tab and its closed detail", () => {
  const target = { id: "shell-running", kind: "step", activityRowOnPhone: true };
  expect(transitionSidePanel({ type: "select", tab: "settings" }, "work", target, false)).toEqual({ kind: "select", tab: "settings" });
  expect(transitionSidePanel({ type: "back" }, "work", target, false)).toEqual({ kind: "close", focus: { tab: "work" } });
  const effect = transitionSidePanel({ type: "back" }, "work", target, true);
  expect(effect).toEqual({ kind: "close", focus: { tab: "work", rowId: "shell-running" } });
  if (effect.kind !== "close") throw new Error("expected Back effect");
  expect(canRestorePanelFocus(effect.focus, "work", undefined, false)).toBe(true);
  expect(canRestorePanelFocus(effect.focus, "settings", undefined, false)).toBe(false);
  expect(canRestorePanelFocus(effect.focus, "work", target, false)).toBe(false);
  expect(canRestorePanelFocus(effect.focus, "work", undefined, true)).toBe(false);
  expect(panelPage("work", "work", target, false)).toEqual({ active: true, drilledIn: true, hidden: false });
  expect(panelPage("possessions", "possessions", target, false)).toEqual({ active: true, drilledIn: false, hidden: false });
});

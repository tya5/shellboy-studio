// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { SidePanelReplyRow, SidePanelWorkSection, workListSections } from "../screens/SidePanelLists";
import { canRestorePanelFocus, panelPage, transitionSidePanel } from "../screens/side-panel-state";

const t = translator("en");

it("renders Running and Pending loading, absent failure, accepted empty, retained failure and bounded empty", () => {
  const host = document.createElement("div");
  const none = t("schedule.none");
  const loading = t("common.loading");
  const refresh = t("activity.refreshFailed");
  const firstError = "first status refusal";
  const cases = [
    { value: undefined, loading: true, lines: [[loading], [loading]] },
    { value: undefined, loading: false, error: firstError, lines: [[firstError], []] },
    { value: [], loading: false, lines: [[none], [none]] },
    { value: [], loading: true, lines: [[none], [none]] },
    { value: [], loading: false, error: "refresh refused", lines: [[refresh, none], [none]] },
    { value: [], loading: false, partial: true, lines: [[], []] },
  ];
  try {
    for (const fact of cases) {
      act(() => render(<>{workListSections.map(section => <SidePanelWorkSection key={section.key} section={section} rows={[]}
        resource={fact} disconnected={false} partial={fact.partial ?? false} readError={fact.error} t={t} />)}</>, host));
      expect([...host.querySelectorAll("section")].map(section => [...section.querySelectorAll("p")].map(p => p.textContent))).toEqual(fact.lines);
      for (const heading of [t("work.running"), t("panel.pending")]) {
        const text = [...host.querySelectorAll("h2,h3,h4")].find(node => node.textContent?.startsWith(heading))?.textContent;
        expect(text?.includes("0+")).toBe(fact.partial ?? false);
      }
      expect(host.textContent).not.toContain(t("work.stale"));
      expect(host.textContent).not.toContain("More work may exist; counts are lower bounds.");
    }
  } finally { act(() => render(null, host)); }
});

it("uses the canonical unknown sender without substituting the missing body label", () => {
  const host = document.createElement("div");
  try {
    act(() => render(<SidePanelReplyRow side="owed_by" t={t} onSelect={() => {}} reply={{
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

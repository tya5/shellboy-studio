// @vitest-environment happy-dom
import "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals-core";
import { fixtureModel, fixturePendingAdapter } from "../../../ui-core/test/fixture";
import { settle, summary } from "../../../data/test/harness";
import { loadPrefs, type DesignContext, type Prefs } from "../../../ui-core/src";
import { App } from "../screens/App";
import { render as renderMounted } from "../../../test/mounted-render";
import { PanelTabs } from "../system/components/PanelTabs";
import { decisionsCount } from "../screens/Conversation";
type Part = { n: number; complete: boolean } | undefined;

// The Decisions tab badge is the for-you count plus the owed_by count (#546); asked_by is not an input.
async function badge(forYou: Part, owed: Part) {
  const host = document.createElement("div");
  const items = [{ id: "decisions", label: "判断", icon: "panel.reply_needed" as const, count: decisionsCount(...[forYou, owed].map(part => part && { count: part.n, exact: part.complete })) }];
  await act(async () => render(<PanelTabs placement="dock" label="Panel" items={items} selected="decisions" onSelect={() => {}} />, host));
  const text = host.querySelector('[role="tab"] .panel-tab-count')?.textContent;
  render(null, host);
  return text;
}

it("sums for-you and owed_by into one badge count", async () => {
  expect(await badge({ n: 0, complete: true }, { n: 2, complete: true })).toBe("2");
  expect(await badge({ n: 1, complete: true }, { n: 1, complete: true })).toBe("2");
  expect(await badge({ n: 0, complete: true }, { n: 0, complete: true })).toBeUndefined();
});

it("marks a partial part as a lower bound and shows no badge when both are unknown", async () => {
  expect(await badge({ n: 2, complete: false }, { n: 0, complete: true })).toBe("2+");
  expect(await badge(undefined, { n: 2, complete: true })).toBe("2+");
  expect(await badge(undefined, undefined)).toBeUndefined();
});

// Studio 558 test 8: For you and the Decisions badge come from the Thread's one children projection. An unread
// own row is loading, never a lasting lower bound; has_children:false gives an exact count; the badge is the body.
describe("For you over the Thread's children", () => {
  type Scenario = "own row unread" | "own row unread, no question" | "has_children false" | "children page complete";
  async function mount(scenario: Scenario) {
    const original = ResizeObserver;
    vi.stubGlobal("ResizeObserver", class extends original {
      constructor(private readonly callback: ResizeObserverCallback) { super(callback); }
      override observe(node: Element) { if (node.matches("[data-panel-root]")) this.callback([], this); }
    });
    const f = await fixtureModel({ route: "conversation", threadId: "lead", lang: "en", ownerResponds: () => true,
      pending: fixturePendingAdapter(scenario === "own row unread, no question" ? []
        : [{ id: "q-lead", threadId: "lead", question: "Ship the release?", askedAt: "2026-11-07T10:00:00.000Z" }]),
      configure(db) {
        db.replies = [];
        if (scenario.startsWith("own row unread")) delete db.threads.lead;
        else db.threads.lead = summary("lead", { ...db.threads.lead, has_children: scenario === "children page complete" });
      } });
    const host = document.createElement("div"); document.body.append(host);
    const context: DesignContext = { model: f.model, prefs: signal<Prefs>(loadPrefs({ read: () => null, write: () => {} }, [{ name: "console", themes: [{ name: "light" }] }])),
      setPrefs: () => {}, designs: [], submitToken: async () => false };
    Object.defineProperty(host, "clientWidth", { configurable: true, value: 1280 });
    await act(async () => { renderMounted(<App context={context} />, host); });
    Object.defineProperty(host.querySelector(".app"), "clientWidth", { configurable: true, value: 1280 });
    await act(async () => { await settle(f.t, f.db); });
    act(() => f.model.setPanelTab("decisions"));
    await act(async () => { await settle(f.t, f.db); });
    vi.unstubAllGlobals();
    const t = f.model.t.value;
    const section = (title: string) => host.querySelector<HTMLElement>(`section[aria-label="${title}"]`);
    const forYou = section(t("panel.forYou"))!;
    return {
      forYou: { state: forYou.dataset.sectionState, count: forYou.querySelector(".sect-count")?.textContent || undefined },
      owed: section(t("panel.heading.reply_needed"))?.querySelector(".sect-count")?.textContent || undefined,
      badge: host.querySelector('[data-panel-tab="decisions"] .panel-tab-count-slot .panel-tab-count')?.textContent || undefined,
      close: () => { renderMounted(null, host); host.remove(); f.model.dispose(); f.data.stop(); },
    };
  }

  it.each<[Scenario, { state: string; count: string | undefined }]>([
    // The own row is unread: the children are unknown, so For you has no count (not "1+") and is loading, not partial.
    ["own row unread", { state: "ready", count: undefined }],
    ["own row unread, no question", { state: "loading", count: undefined }],
    ["has_children false", { state: "ready", count: "1" }],
    ["children page complete", { state: "ready", count: "1" }],
  ])("%s", async (scenario, expected) => {
    const view = await mount(scenario);
    try {
      expect(view.forYou).toEqual(expected);
      // The badge is the body: For you plus Requests received, exact only when both are.
      const parts = [view.forYou.count, view.owed];
      const sum = parts.reduce((total, part) => total + (part ? Number.parseInt(part, 10) : 0), 0);
      const exact = parts.every(part => part !== undefined && !part.endsWith("+"));
      // A tab badge never shows a zero (StableValue fullCount, positiveOnly).
      expect(view.badge).toBe(sum === 0 ? undefined : `${sum}${exact ? "" : "+"}`);
    } finally { view.close(); }
  });
});

// @vitest-environment happy-dom
import "@preact/signals";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals-core";
import { fixtureModel, fixturePendingAdapter } from "../../../ui-core/test/fixture";
import { pendingReply, settle, summary } from "../../../data/test/harness";
import { loadPrefs, type DesignContext, type Prefs } from "../../../ui-core/src";
import { App } from "../screens/App";
import { render as renderMounted } from "../../../test/mounted-render";

// Studio 558 test 8: For you and the Decisions badge come from the Thread's projections. An unread own row
// is loading, never a lasting lower bound; the badge is For you plus Requests received, never Requests sent.
// The remaining evidence combinations are the projection table (ui-core/test/panel-decisions.test.ts).
describe("For you over the Thread's children", () => {
  type Scenario = "own row unread" | "own row unread, no question" | "accepted";
  const asked = (id: string, threadId: string) => ({ id, threadId, question: `Question ${id}?`, askedAt: "2026-11-07T10:00:00.000Z" });
  async function mount(scenario: Scenario) {
    const original = ResizeObserver;
    vi.stubGlobal("ResizeObserver", class extends original {
      constructor(private readonly callback: ResizeObserverCallback) { super(callback); }
      override observe(node: Element) { if (node.matches("[data-panel-root]")) this.callback([], this); }
    });
    const f = await fixtureModel({ route: "conversation", threadId: "lead", lang: "en", ownerResponds: () => true,
      pending: fixturePendingAdapter(scenario === "own row unread" ? [asked("q-lead", "lead")]
        : scenario === "accepted" ? [asked("q-lead", "lead"), asked("q-child", "child")] : []),
      configure(db) {
        db.replies = [];
        if (scenario.startsWith("own row unread")) { delete db.threads.lead; return; }
        db.threads.lead = summary("lead", { ...db.threads.lead, has_children: true });
        db.threads.child = summary("child", { title: "Child", parent_thread_id: "lead", awaiting_named_count: 1 });
        if (scenario === "accepted") db.replies = [
          // Two received by this Thread, three sent by it: the badge counts the received ones only.
          pendingReply("r1", "peer-a", { kind: "thread", thread_id: "lead" }, "Received one"),
          pendingReply("r2", "peer-b", { kind: "thread", thread_id: "lead" }, "Received two"),
          pendingReply("s1", "lead", { kind: "thread", thread_id: "peer-a" }, "Sent one"),
          pendingReply("s2", "lead", { kind: "thread", thread_id: "peer-b" }, "Sent two"),
          pendingReply("s3", "lead", { kind: "thread", thread_id: "peer-c" }, "Sent three"),
        ];
      } });
    const host = document.createElement("div"); document.body.append(host);
    const context: DesignContext = { model: f.model, prefs: signal<Prefs>(loadPrefs({ read: () => null, write: () => {} }, [{ name: "console", themes: [{ name: "light" }] }])),
      updatePrefs: () => {}, designs: [], submitToken: async () => false };
    Object.defineProperty(host, "clientWidth", { configurable: true, value: 1280 });
    await act(async () => { renderMounted(<App context={context} />, host); });
    Object.defineProperty(host.querySelector(".app"), "clientWidth", { configurable: true, value: 1280 });
    await act(async () => { await settle(f.t, f.db); });
    act(() => f.model.setPanelTab("decisions"));
    await act(async () => { await settle(f.t, f.db); });
    vi.unstubAllGlobals();
    const t = f.model.t.value;
    const section = (title: string) => host.querySelector<HTMLElement>(`section[aria-label="${title}"]`);
    const count = (title: string) => section(title)?.querySelector(".sect-count")?.textContent || undefined;
    const forYou = section(t("panel.forYou"))!;
    return {
      forYou: { state: forYou.dataset.sectionState, count: count(t("panel.forYou")) },
      received: count(t("panel.heading.reply_needed")),
      sent: count(t("panel.heading.awaiting_reply")),
      badge: host.querySelector('[data-panel-tab="decisions"] .panel-tab-count-slot .panel-tab-count')?.textContent || undefined,
      close: () => { renderMounted(null, host); host.remove(); f.model.dispose(); f.data.stop(); },
    };
  }

  it.each<[Scenario, Awaited<ReturnType<typeof mount>> extends infer V ? Omit<V, "close"> : never]>([
    // The own row is unread: the children are unknown, so For you has no count (not "1+") and the badge drops that part.
    ["own row unread", { forYou: { state: "ready", count: undefined }, received: "0", sent: "0", badge: undefined }],
    ["own row unread, no question", { forYou: { state: "loading", count: undefined }, received: "0", sent: "0", badge: undefined }],
    // For you 2 (own and child question) plus Requests received 2 is 4; Requests sent 3 is not an input.
    ["accepted", { forYou: { state: "ready", count: "2" }, received: "2", sent: "3", badge: "4" }],
  ])("%s", async (scenario, expected) => {
    const view = await mount(scenario);
    try {
      const { close: _close, ...shown } = view;
      expect(shown).toEqual(expected);
    } finally { view.close(); }
  });
});

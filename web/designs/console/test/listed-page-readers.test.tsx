// @vitest-environment happy-dom
// Studio issue 587: the sidebar's listed pages place rows and nothing else. Each reader below names a quiet
// child Thread that is on no listed page, no child page and not active, from the read that owns its row.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { pendingReply, summary, type CallFrame, type FakeOwnerDb } from "../../../data/test/harness";
import type { DesignContext, Prefs, Route, ViewName } from "../../../ui-core/src";
import { fixtureModel, settle, usageItem, usagePage } from "../../../ui-core/test/fixture";
import { Analytics } from "../screens/Analytics";
import { AppsHost } from "../screens/Apps";
import { ConversationInspectorParts } from "../screens/Conversation";
import { RollingOverview } from "../screens/RollingOverview";
import { OverlayHost } from "../system/components/OverlayHost";
import { SectionLayoutContext } from "../system/components/SectionNav";
import { ThreadMovePicker } from "../system/components/ThreadMovePicker";

const TITLE = "Quiet child";
type Args = { thread_ids?: string[]; group_by?: string; cursor?: string; query?: string; parent_thread_id?: string };
const args = (call: CallFrame) => call.args as Args;

async function mounted(route: { view: ViewName; threadId?: string; section?: Route["section"] }, draw: (context: DesignContext) => ComponentChild,
  configure: (db: FakeOwnerDb, answer: (call: CallFrame) => ReturnType<FakeOwnerDb["answer"]>) => FakeOwnerDb["answer"] | undefined = () => undefined, capabilities?: string[]) {
  const f = await fixtureModel({ route: route.view, threadId: route.threadId, section: route.section, capabilities, configure(db) {
    db.threads.quiet = summary("quiet", { title: TITLE, parent_thread_id: "lead" });
    const plain = db.answer.bind(db);
    // The owner has the row; no list page returns it.
    const listed = (call: CallFrame) => {
      const out = plain(call);
      return call.command === "thread.list" && !args(call).thread_ids && out.ok
        ? { ...out, result: { ...out.result as object, items: (out.result as { items: { thread_id: string }[] }).items.filter(row => row.thread_id !== "quiet") } } : out;
    };
    const own = configure(db, listed);
    db.answer = own ?? listed;
  } });
  const host = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: [], prefs, updatePrefs() {}, submitToken: async () => true };
  const idle = () => act(async () => { await settle(f.t, f.db); });
  await act(async () => { render(<SectionLayoutContext.Provider value={{ ...context, t: f.model.t.value, narrow: false }}>{draw(context)}</SectionLayoutContext.Provider>, host); });
  // Once for the screen's own read, once for the rows it then names.
  await idle(); await idle();
  const button = (label: string) => [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === label);
  return { ...f, host, idle, button, done() { act(() => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); } };
}
const usageBy = (group: string, items: () => unknown) => (_db: FakeOwnerDb, answer: (call: CallFrame) => ReturnType<FakeOwnerDb["answer"]>) => (call: CallFrame) =>
  call.command === "usage.get" && args(call).group_by === group ? { ok: true as const, result: items() } : answer(call);
const quietUsage = () => usagePage([usageItem("quiet", { input: 160, cached: 150, output: 10 })]);

it("names and links a quiet child in Analytics by Thread, in the ranking and in the detailed table", async () => {
  const f = await mounted({ view: "analytics", section: "threads" }, context => <Analytics context={context} />, usageBy("thread", quietUsage));
  try {
    expect(f.host.querySelector("table[data-compact] tbody")?.textContent).toContain(TITLE);
    await act(async () => { f.button(f.model.t.value("ranking.viewTable"))!.click(); });
    await f.idle(); await f.idle();
    expect(f.host.querySelector('tbody a[href="#/conversation/quiet"]')?.textContent).toContain(TITLE);
    // A new Core has the same Thread; the open screen reads its name again.
    f.db.threads.quiet = summary("quiet", { title: "Renamed child", parent_thread_id: "lead" });
    await act(async () => { f.t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { protocol_version: 5, instance_id: "successor", capabilities: [] } } }); });
    await f.idle();
    expect(f.data.threadRows.value.get("quiet")?.title).toBe("Renamed child");
    act(() => render(null, f.host));
    expect(f.data.heldThreadIds.value).toEqual([]);
  } finally { f.done(); }
});

it("names a quiet child in the compaction view", async () => {
  const f = await mounted({ view: "analytics", section: "compaction", threadId: "quiet" }, context => <Analytics context={context} />);
  try { expect(f.host.textContent).toContain(TITLE); } finally { f.done(); }
});

it("names the hour's ranked Threads, and the scope menu's other Threads once it is opened", async () => {
  const keys = [...Array.from({ length: 25 }, (_, i) => `top-${i}`), "quiet"];
  const f = await mounted({ view: "analytics", section: "overview" }, context => <RollingOverview context={context} />,
    (db, answer) => {
      keys.slice(0, 25).forEach(id => { db.threads[id] = summary(id, { title: `Title ${id}`, archived_at: "2026-11-01T00:00:00Z" }); });
      return usageBy("thread", () => usagePage(keys.map((key, i) => usageItem(key, { input: null, cached: null, output: null, count: 26 - i }))))(db, answer);
    });
  try {
    act(() => f.model.insights.setRollingPeriod());
    await f.idle();
    await act(async () => { f.host.querySelector<HTMLButtonElement>(`button[aria-label="${f.model.t.value("analytics.previousBucket")}"]`)!.click(); });
    await f.idle(); await f.idle();
    const scope = f.host.querySelector("select")!;
    const label = () => [...scope.options].find(option => option.value === "quiet")?.textContent;
    expect(scope.closest("[role=region]")!.querySelector("tbody")?.textContent).toContain("Title top-24");
    expect(label()).toBe("quiet");
    await act(async () => { scope.focus(); });
    await f.idle();
    expect(label()).toBe(TITLE);
  } finally { f.done(); }
});

it("names a quiet child as the recipient of a sent request", async () => {
  let context: DesignContext;
  const f = await mounted({ view: "conversation", threadId: "lead" }, drawn => {
    context = drawn;
    return <ConversationInspectorParts context={drawn.model.data.threadContext("lead")} sections={["thread-requests"]}
      runtime={{ model: context.model, visible: true, shown: true, jumpQueued() { return false; }, artifactPlatform: undefined }} />;
  }, db => { db.replies.push(pendingReply("sent", "lead", { kind: "thread", thread_id: "quiet" }, "Check the plan")); return undefined; });
  try {
    expect(f.host.querySelector('[data-panel-row-id="sent"]')?.textContent).toContain(TITLE);
  } finally { f.done(); }
});

it("names a quiet child on its App card", async () => {
  const f = await mounted({ view: "apps" }, context => <AppsHost context={context} />,
    (_db, answer) => call => call.command === "apps.list" ? { ok: true, result: { apps: [{ name: "board", title: "Board", thread: "quiet" }] } } : answer(call));
  try {
    act(() => { f.model.applyRoute({ view: "apps", threadId: "quiet" }); });
    await f.idle(); await f.idle();
    expect(f.host.textContent).toContain(f.model.t.value("apps.bound", { title: TITLE }));
  } finally { f.done(); }
});

it("offers any live Thread as a parent, page by page and by filter, and keeps shown rows until the filter's result", async () => {
  let refuse = false;
  const f = await mounted({ view: "conversation", threadId: "lead" }, context => {
    const actions = context.model.threadActions.peek();
    actions.pickParent("lead", "Improve history search", undefined, null);
    return <OverlayHost><ThreadMovePicker model={context.model} actions={actions} opener={() => null} fallback={() => null} /></OverlayHost>;
  }, (_db, answer) => call => {
    if (call.command === "thread.set") return { ok: true, result: { thread_id: "lead", parent_thread_id: args(call).parent_thread_id } as never };
    if (call.command !== "thread.list" || args(call).thread_ids || (call.args as { order?: string }).order !== "created") return answer(call);
    if (refuse) return { ok: false, code: "busy", message: "Core is busy" };
    if (args(call).query !== undefined) return { ok: true, result: { items: [summary("quiet", { title: TITLE })] } };
    return { ok: true, result: args(call).cursor ? { items: [summary("quiet", { title: TITLE })] } : { items: [summary("lead"), summary("newest", { title: "Newest" })], next_cursor: "older" } };
  }, ["thread.reparent"]);
  const options = () => [...f.host.querySelectorAll("[data-picker-result]")].map(item => item.textContent);
  const filter = (value: string) => { const field = f.host.querySelector("input")!; field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); };
  const none = f.model.t.value("org.noParent");
  try {
    expect(options()).toEqual([none, "Newest"]);
    await act(async () => { f.button(f.model.t.value("threads.more"))!.click(); });
    await f.idle();
    expect(options()).toEqual([none, "Newest", TITLE]);
    act(() => filter("qui"));
    expect(options()).toEqual([none, "Newest", TITLE]);
    await f.idle();
    expect(options()).toEqual([none, TITLE]);
    const sent = f.t.calls("thread.list").map(args).filter(call => call.query !== undefined);
    expect(sent).toEqual([{ order: "created", limit: 50, query: "qui" }]);
    refuse = true;
    act(() => filter("other"));
    await f.idle();
    expect(options()).toEqual([none, TITLE]);
    expect(f.host.textContent).toContain("Couldn't read this.");
    refuse = false;
    act(() => filter(""));
    await f.idle();
    expect(options()).toEqual([none, "Newest"]);
    expect(f.host.textContent).not.toContain("Couldn't read this.");
    act(() => filter("qui"));
    await f.idle();
    await act(async () => { f.button(TITLE)!.click(); });
    // The choice outlives the filter that found it.
    act(() => filter(""));
    await f.idle();
    expect(f.host.querySelector('[role="status"]')?.textContent).toBe(TITLE);
    await act(async () => { f.button(f.model.t.value("picker.choose"))!.click(); });
    expect(f.host.textContent).toContain(f.model.t.value("org.previewUnder", { title: "Improve history search", parent: TITLE }));
    await act(async () => { f.button(f.model.t.value("org.confirmMove"))!.click(); });
    await f.idle();
    expect(f.t.calls("thread.set").map(args)).toEqual([{ thread_id: "lead", parent_thread_id: "quiet" }]);
  } finally { f.done(); }
});

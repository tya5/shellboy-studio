// @vitest-environment happy-dom
// Studio issue 612: a screen reads the rows it shows by ID. A commit of a Thread the screen does not show renders
// nothing in it; a commit of a shown row renders it with the new facts, and a row that leaves the store shows the
// screen's form for a row it does not have.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { options, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { activeCursor, pendingReply, summary, type CallFrame, type FakeOwnerDb } from "../../../data/test/harness";
import type { DesignContext, Prefs, Route, ViewName } from "../../../ui-core/src";
import { fixtureModel, settle, usageItem, usagePage } from "../../../ui-core/test/fixture";
import { Analytics } from "../screens/Analytics";
import { ConversationInspectorParts } from "../screens/Conversation";
import { Inbox } from "../screens/Inbox";
import { SectionLayoutContext } from "../system/components/SectionNav";

const SHOWN = "Shown Thread";

async function mounted(route: { view: ViewName; threadId?: string; section?: Route["section"] }, draw: (context: DesignContext) => ComponentChild,
  configure: (db: FakeOwnerDb) => void = () => {}) {
  const f = await fixtureModel({ route: route.view, threadId: route.threadId, section: route.section, realPending: true,
    capabilities: ["history.window", "events.thread_summary"], configure(db) {
    db.threads.shown = summary("shown", { title: SHOWN, parent_thread_id: "lead" });
    db.threads.elsewhere = summary("elsewhere", { title: "Read elsewhere" });
    configure(db);
    // Only a read by ID brings this row: no list page returns it.
    const answer = db.answer.bind(db);
    db.answer = (call: CallFrame) => {
      const out = answer(call);
      return call.command === "thread.list" && !(call.args as { thread_ids?: string[] }).thread_ids && out.ok
        ? { ...out, result: { ...out.result as object, items: (out.result as { items: { thread_id: string }[] }).items.filter(row => row.thread_id !== "elsewhere") } } : out;
    };
  } });
  // The sidebar's list holds the other Threads at their change positions, as in the App; another reader may add one.
  const sidebar = f.data.trackThreadList();
  const others = signal<string[]>([]);
  const stopOthers = f.data.trackThreadRows(() => others.value);
  const host = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: [], prefs, updatePrefs() {}, submitToken: async () => true };
  const idle = () => act(async () => { await settle(f.t, f.db); });
  await act(async () => { render(<SectionLayoutContext.Provider value={{ ...context, t: f.model.t.value, narrow: false }}>{draw(context)}</SectionLayoutContext.Provider>, host); });
  await idle(); await idle();
  let seq = 0;
  /** Renders of the named component while one Thread changes; a renamed row arrives with the change, as Core sends it. */
  const renders = async (component: string, id: string | undefined, change: () => void) => {
    let count = 0;
    const previous = options.diffed;
    options.diffed = vnode => {
      if (typeof vnode.type === "function" && vnode.type.name === component) count++;
      previous?.(vnode);
    };
    try {
      change();
      const row = id === undefined ? undefined : f.db.threads[id];
      if (row) seq++;
      if (id !== undefined) await act(async () => { f.t.push({ t: "changed", list: false, config_changed: false, thread_ids: [id], ...(row && {
        summaries: { from: activeCursor(seq - 1), to: activeCursor(seq), changes: [{ thread_id: id, seq, summary: { ...row, active: true } }] } }) }); });
      await idle(); await idle();
    } finally { options.diffed = previous; }
    return count;
  };
  return { ...f, host, renders, others, done() { stopOthers(); sidebar.close(); act(() => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); } };
}

/** Another Thread's commit renders nothing; the shown row's renders it with its new title. */
async function readsByRow(f: Awaited<ReturnType<typeof mounted>>, component: string, shown: () => string | null | undefined) {
  expect(shown()).toContain(SHOWN);
  // Another Thread commits. Its row arrives for another reader, with no change frame: a change of any Thread also
  // rereads the Inbox's question lists, which is that list's request, not a row read.
  expect(f.data.threadRows.value.has("elsewhere")).toBe(false);
  const other = await f.renders(component, undefined, () => { f.others.value = ["elsewhere"]; });
  expect(f.data.threadRows.value.get("elsewhere")?.title).toBe("Read elsewhere");
  expect(other).toBe(0);
  const own = await f.renders(component, "shown", () => { f.db.threads.shown = { ...f.db.threads.shown!, title: "Shown Thread renamed" }; });
  expect(f.data.threadRows.value.get("shown")?.title).toBe("Shown Thread renamed");
  expect(shown()).toContain("Shown Thread renamed");
  expect(own).toBeGreaterThan(0);
}

it("the Inbox renders on a commit of an asking Thread it shows, not of another Thread", async () => {
  const f = await mounted({ view: "inbox" }, context => <Inbox model={context.model} owners={undefined} />,
    db => { db.replies.push(pendingReply("question", "shown", { kind: "name", name: "human" }, "Which plan?")); });
  try { await readsByRow(f, "InboxView", () => f.host.querySelector(".inbox")?.textContent); } finally { f.done(); }
});

it("Analytics by Thread renders on a commit of a ranked Thread, not of another Thread", async () => {
  const f = await mounted({ view: "analytics", section: "threads" }, context => <Analytics context={context} />, db => {
    const answer = db.answer.bind(db);
    db.answer = (call: CallFrame) => call.command === "usage.get" && (call.args as { group_by?: string }).group_by === "thread"
      ? { ok: true, result: usagePage([usageItem("shown", { input: 160, cached: 150, output: 10 })]) } : answer(call);
  });
  const ranking = () => f.host.querySelector("table[data-compact] tbody")?.textContent;
  try {
    await readsByRow(f, "ByThread", ranking);
    // The Thread leaves the store: the ranking names it by ID at that commit, not by its last title.
    await f.renders("ByThread", "shown", () => { delete f.db.threads.shown; });
    expect(f.data.threadRows.value.has("shown")).toBe(false);
    expect(ranking()).not.toContain("Shown Thread renamed");
    expect(ranking()).toContain("shown");
  } finally { f.done(); }
});

it("the Conversation panel renders on a commit of a recipient it shows, not of another Thread", async () => {
  const f = await mounted({ view: "conversation", threadId: "lead" }, context =>
    <ConversationInspectorParts context={context.model.data.threadContext("lead")} sections={["thread-requests"]}
      runtime={{ model: context.model, visible: true, shown: true, jumpQueued() { return false; }, artifactPlatform: undefined }} />,
  db => { db.replies.push(pendingReply("sent", "lead", { kind: "thread", thread_id: "shown" }, "Check the plan")); });
  const row = () => f.host.querySelector('[data-panel-row-id="sent"]')?.textContent;
  try {
    await readsByRow(f, "ConversationInspectorParts", row);
    // The recipient leaves the store: the row names it by ID at that commit, not by its last title.
    await f.renders("ConversationInspectorParts", "shown", () => { delete f.db.threads.shown; });
    expect(f.data.threadRows.value.has("shown")).toBe(false);
    expect(row()).not.toContain("Shown Thread renamed");
    expect(row()).toContain("shown");
  } finally { f.done(); }
});

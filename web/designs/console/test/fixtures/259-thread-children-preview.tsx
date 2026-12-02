import "@preact/signals";
import { render } from "preact";
import { signal } from "@preact/signals-core";
import { fixtureModel } from "../../../../ui-core/test/fixture";
import { details, flush, settle, summary } from "../../../../data/test/harness";
import type { DesignContext } from "../../../../ui-core/src";
import { loadPrefs } from "../../../../ui-core/src/prefs";
import { DESIGNS } from "../../../../designs/registry";
import { App } from "../../../../designs/console/screens/App";
import { sidebarGroups } from "../../../../ui-core/src/sidebar";
import { ThreadItem } from "../../../../designs/console/system/components/ThreadItem";
import "../../../../designs/console/system/tokens/console.css";
import "../../../../designs/console/system/tokens/light.css";
import "../../../../designs/console/system/tokens/terminal.css";
import "../../../../designs/console/system/components.css";
import "../../../../designs/console/system/layout.css";

const params = new URLSearchParams(location.search);
const state = params.get("state") ?? "collapsed";
const isMain = params.get("version") === "main";
document.documentElement.dataset.ds = params.get("theme") === "dark" ? "terminal" : "light";
const dbData = (db: import("../../../../data/test/harness").FakeOwnerDb) => {
  db.threads = {};
  db.details = {};
  const roots = [
    ["all-parent", "Project planning", {}],
    ["pin-parent", "Pinned project", { tags: ["pin"] }],
    ["archive-parent", "Archived project", { archived_at: "2026-01-01T00:00:00Z" }],
  ] as const;
  for (const [id, title, extra] of roots) {
    db.threads[id] = summary(id, { title, ...extra });
    db.details[id] = details(id, { title });
  }
  for (let i = 0; i < 49; i++) {
    const id = `top-filler-${i}`;
    db.threads[id] = summary(id, { title: i === 0 ? "Weekly notes" : `Other saved Thread ${i + 1}` });
    db.details[id] = details(id);
  }
  for (let i = 0; i < 49; i++) {
    const id = `archive-filler-${i}`;
    db.threads[id] = summary(id, { title: `Archived note ${i + 1}`, archived_at: "2026-01-01T00:00:00Z" });
    db.details[id] = details(id);
  }
  for (const [id, archived] of [["all-parent", false], ["pin-parent", false], ["archive-parent", true]] as const) {
    for (let i = 0; i < 6; i++) {
      const child = `${id}-child-${i}`;
      db.threads[child] = summary(child, { title: ["Design proposal", "Implementation notes", "Older re-parented child", "Release checklist", "Follow-up review", "Validation notes"][i]!, parent_thread_id: id, ...(archived ? { archived_at: "2026-01-01T00:00:00Z" } : {}) });
      db.details[child] = details(child);
    }
  }
};
const f = await fixtureModel({ route: "conversation", threadId: "all-parent", capabilities: ["history.window", "thread.tags"], settle: false, configure: dbData });
async function answerOneParentPage(parentId: string) {
  let call = f.t.calls("thread.list").find(frame => !f.db.answered.has(frame.id) && (frame.args as { parent?: string }).parent === parentId);
  for (let i = 0; !call && i < 100; i++) {
    await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
    call = f.t.calls("thread.list").find(frame => !f.db.answered.has(frame.id) && (frame.args as { parent?: string }).parent === parentId);
  }
  if (!call) throw new Error(`No pending parent page for ${parentId}`);
  (call.args as { limit?: number }).limit = 3;
  f.db.answered.add(call.id);
  const response = f.db.answer(call);
  if (!response.ok) f.t.ownerError(call.id, response.code, response.message ?? response.code, response.details);
  else f.t.ok(call.id, response.result);
  await flush();
}
const store = { read: () => null, write: (_value: string) => {} };
const prefs = signal(loadPrefs(store, DESIGNS));
const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false, setPrefs(change) { prefs.value = { ...prefs.peek(), ...change }; } };
render(<App context={context} />, document.getElementById("root")!);
await settle(f.t, f.db);
const parentButton = (band: string, id: string) => {
  const group = [...document.querySelectorAll<HTMLElement>(".tgroup")].find(node => node.getAttribute("aria-label") === band);
  const link = group?.querySelector<HTMLAnchorElement>(`a[href="#/conversation/${id}"]`);
  return link?.closest("[data-thread-row]")?.querySelector<HTMLButtonElement>(".children-chip button");
};
const expand = async (band: string, id: string, answerReads: boolean) => {
  parentButton(band, id)?.click();
  if (answerReads) await answerOneParentPage(id);
};
if (["loading", "more", "after"].includes(state)) {
  await expand("All", "all-parent", !isMain && state !== "loading");
  if (state === "after") {
    const more = [...document.querySelectorAll<HTMLButtonElement>(".thread-tree-more")].find(button => button.closest("[role=tree]")?.getAttribute("aria-label")?.startsWith("All"));
    more?.click();
    await answerOneParentPage("all-parent");
  }
} else if (state === "bands") {
  await expand("Pinned", "pin-parent", !isMain);
  await expand("Archived", "archive-parent", !isMain);
}
if (!isMain && state === "loading") {
  const tree = [...document.querySelectorAll<HTMLElement>("[role=tree]")].find(node => node.getAttribute("aria-label")?.startsWith("All"));
  tree?.setAttribute("aria-busy", "true");
  const slot = document.createElement("div");
  tree?.append(slot);
  render(<ThreadItem href="#/conversation/loading" title="Loading…" status={undefined} statusLabel="" depth={1} treePosition={{ posinset: 1, setsize: -1 }} current={false} pending={0} sidebar />, slot);
  slot.querySelector<HTMLElement>("[role=treeitem]")?.setAttribute("tabindex", "-1");
}
(window as Window & { __previewData?: unknown }).__previewData = { calls: f.t.calls("thread.list").map(call => call.args), childPages: [...f.model.data.childLists.value.entries()], rows: [...f.model.data.threadRows.value.entries()].filter(([id]) => id.includes("all-parent-child")).map(([id,row]) => [id,row.parent_thread_id,row.has_children]), list:f.model.data.threadList.value.items.slice(0,5).map(r=>r.thread_id), openParents:prefs.value.sidebarOpenParents, projected:sidebarGroups([...f.model.data.threadList.value.items], f.model.data.pinnedThreadIds.value, undefined, false, f.model.data.threadList.value.items, f.model.data.archivedList.value.items, false, { pins:new Map(), archive:new Map(), all:new Map([["all-parent", [...f.model.data.childLists.value.values()][0]?.items.flatMap(id=>{const r=f.model.data.threadRows.value.get(id);return r?[r]:[]})??[]]]) }).find(g=>g.key==="all")?.rows.slice(0,8).map(r=>[r.summary.thread_id,r.depth]) };
const ready = () => {
  const trees = [...document.querySelectorAll<HTMLElement>("[role=tree]")];
  if (state === "loading") return isMain ? true : f.t.calls("thread.list").some(call => (call.args as { parent?: string }).parent === "all-parent") && parentButton("All", "all-parent")?.getAttribute("aria-expanded") === "true" && !!document.querySelector('[href="#/conversation/loading"]');
  if (state === "more") return isMain ? true : trees.some(tree => tree.querySelector(".thread-tree-more"));
  if (state === "after") return isMain ? true : trees.some(tree => tree.querySelectorAll('[role="treeitem"][aria-level="2"]').length > 3);
  if (state === "bands") return isMain ? true : trees.some(tree => tree.querySelector(".thread-tree-more"));
  if (state === "leaf") return !!document.querySelector('[href="#/conversation/top-filler-0"]');
  return isMain ? true : !!parentButton("All", "all-parent")?.getAttribute("aria-expanded");
};
for (let i = 0; i < 1000 && !ready(); i++) await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
if (!ready()) throw new Error(`Preview state did not render: ${state}`);
(document.documentElement as HTMLElement).dataset.previewReady = state;
(document.documentElement as HTMLElement).dataset.previewVersion = isMain ? "main" : "current";
(window as Window & { __previewData?: unknown }).__previewData = { calls: f.t.calls("thread.list").map(call => call.args) };

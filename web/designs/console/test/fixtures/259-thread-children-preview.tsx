import "@preact/signals";
import { render } from "preact";
import { signal } from "@preact/signals-core";
import { fixtureModel } from "../../../../ui-core/test/fixture";
import { details, flush, settle, summary } from "../../../../data/test/harness";
import type { DesignContext } from "../../../../ui-core/src";
import { loadPrefs } from "../../../../ui-core/src/prefs";
import { DESIGNS } from "../../../../designs/registry";
import { App } from "../../../../designs/console/screens/App";
import "../../../../designs/console/system/tokens/console.css";
import "../../../../designs/console/system/tokens/light.css";
import "../../../../designs/console/system/tokens/terminal.css";
import "../../../../designs/console/system/components.css";
import "../../../../designs/console/system/layout.css";

window.addEventListener("error", event => { (window as Window & { __previewError?: string }).__previewError = event.message; });
window.addEventListener("unhandledrejection", event => { (window as Window & { __previewError?: string }).__previewError = String(event.reason); });
const params = new URLSearchParams(location.search);
const state = params.get("state") ?? "collapsed";
const isMain = params.get("version") === "main";
document.documentElement.dataset.ds = params.get("theme") === "dark" ? "terminal" : "light";
const dbData = (db: import("../../../../data/test/harness").FakeOwnerDb) => {
  db.threads = {};
  db.details = {};
  const roots = [
    ["all-parent", "Project planning", { has_children: true }],
    ["pin-parent", "Pinned project", { tags: ["pin"], has_children: true }],
    ["archive-parent", "Archived project", { archived_at: "2026-01-01T00:00:00Z", has_children: true }],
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
async function answerOneParentPage(parentId: string, from = 0) {
  let call = f.t.calls("thread.list").slice(from).find(frame => !f.db.answered.has(frame.id) && (frame.args as { parent?: string }).parent === parentId);
  for (let i = 0; !call && i < 100; i++) {
    await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
    call = f.t.calls("thread.list").slice(from).find(frame => !f.db.answered.has(frame.id) && (frame.args as { parent?: string }).parent === parentId);
  }
  if (!call) throw new Error(`No pending parent page for ${parentId}`);
  const previewCall = { ...call, args: { ...call.args as object, limit: 3 } };
  f.db.answered.add(call.id);
  const response = f.db.answer(previewCall);
  if (!response.ok) f.t.ownerError(call.id, response.code, response.message ?? response.code, response.details);
  else f.t.ok(call.id, response.result);
  await flush();
}
const store = { read: () => null, write: (_value: string) => {} };
const prefs = signal(loadPrefs(store, DESIGNS));
const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false, setPrefs(change) { prefs.value = { ...prefs.peek(), ...change }; } };
render(<App context={context} />, document.getElementById("root")!);
await settle(f.t, f.db);
if (window.innerWidth <= 899) {
  document.querySelector<HTMLButtonElement>(".menu button")?.click();
  for (let i = 0; i < 1000 && !document.querySelector("#thread-sidebar[open]"); i++) await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
  if (!document.querySelector("#thread-sidebar[open]")) throw new Error("Phone drawer did not open for fixture interaction");
}
const parentButton = (band: string, id: string) => {
  const group = [...document.querySelectorAll<HTMLElement>(".tgroup")].find(node => node.getAttribute("aria-label") === band);
  const link = group?.querySelector<HTMLAnchorElement>(`a[href="#/conversation/${id}"]`);
  return link?.closest("[data-thread-row]")?.querySelector<HTMLButtonElement>(".children-chip button");
};
const expand = async (band: string, id: string, answerReads: boolean) => {
  parentButton(band, id)?.click();
  if (answerReads) await answerOneParentPage(id);
};
if (!isMain && ["loading", "more", "after"].includes(state)) {
  await expand("All", "all-parent", !isMain && state !== "loading");
  if (state === "loading") { parentButton("Pinned", "pin-parent")?.click(); for (let i = 0; i < 100 && !f.t.calls("thread.list").some(call => (call.args as { parent?: string }).parent === "pin-parent"); i++) await new Promise(resolve => requestAnimationFrame(() => resolve(undefined))); }
  if (state === "after") {
    const more = [...document.querySelectorAll<HTMLButtonElement>('button[id^="thread-tree-more-"]')].find(button => button.closest("[role=tree]")?.getAttribute("aria-label")?.startsWith("All"));
    more?.click();
    await answerOneParentPage("all-parent");
  }
} else if (!isMain && state === "bands") {
  const archivedGroup = [...document.querySelectorAll<HTMLElement>(".tgroup")].find(node => node.getAttribute("aria-label") === "Archived");
  const archiveToggle = archivedGroup?.querySelector<HTMLButtonElement>(".tgroup-toggle");
  if (archiveToggle?.getAttribute("aria-expanded") === "false") { archiveToggle.click(); await flush(); }
  await expand("Pinned", "pin-parent", !isMain);
  await expand("Archived", "archive-parent", !isMain);
}


const ready = () => {
  const trees = [...document.querySelectorAll<HTMLElement>("[role=tree]")];
  if (state === "loading") return isMain ? true : ["All", "Pinned"].every(band => {
    const group = [...document.querySelectorAll<HTMLElement>(".tgroup")].find(node => node.getAttribute("aria-label") === band);
    const parent = group?.querySelector<HTMLAnchorElement>(`a[href="#/conversation/${band === "All" ? "all-parent" : "pin-parent"}"]`);
    const branch = parent?.closest('[role="treeitem"]')?.querySelector(':scope > [role="group"]');
    return !!group?.querySelector('[role=tree] button[id^="thread-tree-more-"]') && branch?.getAttribute("aria-busy") === "true";
  });
  if (state === "more") return isMain ? true : trees.some(tree => tree.querySelector('button[id^="thread-tree-more-"]'));
  if (state === "after") return isMain ? true : trees.some(tree => tree.querySelectorAll('[role="treeitem"][aria-level="2"]').length > 3);
  if (state === "bands") return isMain ? true : [["Pinned", "pin-parent"], ["Archived", "archive-parent"]].every(([band, id]) => {
    const group = [...document.querySelectorAll<HTMLElement>(".tgroup")].find(node => node.getAttribute("aria-label") === band);
    return parentButton(band!, id!)?.getAttribute("aria-expanded") === "true"
      && !!group?.querySelector(`a[href="#/conversation/${id}-child-0"]`)
      && !!group?.querySelector('button[id^="thread-tree-more-"]');
  });
  if (state === "leaf") return !!document.querySelector('[href="#/conversation/top-filler-0"]');
  if (state === "collapsed") return isMain ? !!document.querySelector('[href="#/conversation/all-parent"]') : !!parentButton("All", "all-parent");
  return isMain ? true : !!parentButton("All", "all-parent")?.getAttribute("aria-expanded");
};
for (let i = 0; i < 1000 && !ready(); i++) await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
if (!ready()) throw new Error(`Preview state did not render: ${state}`);
(document.documentElement as HTMLElement).dataset.previewReady = state;
(document.documentElement as HTMLElement).dataset.previewVersion = isMain ? "main" : "current";
(document.documentElement as HTMLElement).dataset.previewTheme = params.get("theme") ?? "light";
(window as Window & { __previewData?: unknown }).__previewData = { calls: f.t.calls("thread.list").map(call => call.args) };

if (!isMain && state === "more") {
  // The browser drives Enter. Only owner-side fixture replies are controlled here.
  Object.assign(window, { previewOwner: {
    calls: () => f.t.calls("thread.list").filter(call => (call.args as { parent?: string }).parent === "all-parent").map(call => call.args),
    offset: () => f.t.calls("thread.list").length,
    refresh: () => f.t.push({ t: "changed", list: true, config_changed: false, thread_ids: [] }),
    flushOtherReads: async () => {
      for (const call of f.t.calls()) {
        if (f.db.answered.has(call.id) || call.command === "thread.list" && (call.args as { parent?: string }).parent === "all-parent") continue;
        f.db.answered.add(call.id);
        const response = f.db.answer(call);
        if (response.ok) f.t.ok(call.id, response.result);
        else f.t.ownerError(call.id, response.code, response.message ?? response.code, response.details);
      }
      await flush();
    },
    answer: (from: number) => answerOneParentPage("all-parent", from),
  } });
}

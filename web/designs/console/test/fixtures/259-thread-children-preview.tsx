import "@preact/signals";
import { act } from "preact/test-utils";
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
type ParentPage = ReturnType<typeof f.t.calls>[number];
const requestParentPage = (id: string, cursor?: string) => f.t.request("thread.list", frame => {
  const args = frame.args as { parent?: string; archived?: string; cursor?: string };
  return frame.selected_instance === undefined && args.parent === id
    && args.archived === (id === "archive-parent" ? "only" : "exclude") && args.cursor === cursor;
});
async function answerParentPage(call: ParentPage) {
  const previewCall = { ...call, args: { ...call.args as object, limit: 3 } };
  f.db.answered.add(call.id);
  const response = f.db.answer(previewCall);
  await act(async () => {
    if (!response.ok) f.t.ownerError(call.id, response.code, response.message ?? response.code, response.details);
    else f.t.ok(call.id, response.result);
    await flush();
  });
  return response.ok ? (response.result as { next_cursor?: string }).next_cursor : undefined;
}
const store = { read: () => null, write: (_value: string) => {} };
const prefs = signal(loadPrefs(store, DESIGNS));
const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false, updatePrefs(change) { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; } };
render(<App context={context} />, document.getElementById("root")!);
await settle(f.t, f.db);
if (window.innerWidth <= 899) {
  await act(async () => { document.querySelector<HTMLButtonElement>(".menu button")?.click(); });
  if (!document.querySelector("#thread-sidebar[open]")) throw new Error("Phone fixture drawer did not open");
}
const parentButton = (band: string, id: string) => {
  const group = [...document.querySelectorAll<HTMLElement>(".tgroup")].find(node => node.getAttribute("aria-label") === band);
  const link = group?.querySelector<HTMLAnchorElement>(`a[href="#/conversation/${id}"]`);
  return link?.closest("[data-thread-row]")?.querySelector<HTMLButtonElement>(".children-chip button");
};
const expand = async (band: string, id: string, answerReads: boolean) => {
  const request = requestParentPage(id);
  parentButton(band, id)?.click();
  const call = await request;
  if (answerReads) return answerParentPage(call);
};
if (!isMain && ["loading", "more", "after"].includes(state)) {
  const cursor = await expand("All", "all-parent", state !== "loading");
  if (state === "loading") await expand("Pinned", "pin-parent", false);
  if (state === "after") {
    const more = [...document.querySelectorAll<HTMLButtonElement>('button[id^="thread-tree-more-"]')].find(button => button.closest("[role=tree]")?.getAttribute("aria-label")?.startsWith("All"));
    if (!cursor) throw new Error("All parent fixture did not return a continuation");
    const request = requestParentPage("all-parent", cursor);
    more?.click();
    await answerParentPage(await request);
  }
} else if (!isMain && state === "bands") {
  const archivedGroup = [...document.querySelectorAll<HTMLElement>(".tgroup")].find(node => node.getAttribute("aria-label") === "Archived");
  const archiveToggle = archivedGroup?.querySelector<HTMLButtonElement>(".tgroup-toggle");
  if (archiveToggle?.getAttribute("aria-expanded") === "false") { archiveToggle.click(); await flush(); }
  await expand("Pinned", "pin-parent", !isMain);
  await expand("Archived", "archive-parent", !isMain);
}

// @vitest-environment happy-dom
// Heading order (#564): in DOM order every heading is at most one level deeper than the heading before it, on Conversation (every inspector
// tab), Inbox, Settings (every section) and Analytics. Real App mount on the fixture owner. The inspector and the SectionNav group labels
// have a real place in the outline, and there is no hidden duplicate heading.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { loadPrefs } from "../../../ui-core/src/prefs";
import { parseRoute } from "../../../ui-core/src/route";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { summary, details, settle } from "../../../data/test/harness";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

type Seen = { level: number; text: string };
const outline = (host: ParentNode): Seen[] => [...host.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6,[role=heading]")]
  .filter(heading => !heading.closest("[hidden],[inert]"))
  .map(heading => ({ level: Number(heading.getAttribute("aria-level") ?? heading.tagName[1]), text: (heading.textContent ?? "").trim().slice(0, 30) }));
/** A heading may stay or go up any number of levels, and go down by one. */
const skips = (seen: Seen[]) => seen.flatMap((heading, i) => i > 0 && heading.level > seen[i - 1]!.level + 1 ? [`${seen[i - 1]!.text} (h${seen[i - 1]!.level}) -> ${heading.text} (h${heading.level})`] : []);

async function mount(route: Parameters<typeof fixtureModel>[0]) {
  const f = await fixtureModel({ capabilities: ["history.window"], lang: "en", ...route, configure(db) {
    db.history.lead = [{ node_id: "u1", kind: "user", selection: { ordinal: 0 }, items: [{ kind: "text", item_identity: "u1", text: "Hello", text_complete: true }] }];
    db.work.lead = []; db.historyRevisions.lead = 1;
    db.threads = { lead: summary("lead", { title: "Studio worker", state: "idle", activity: "idle", has_children: true }),
      docs: summary("docs", { title: "Docs pass", parent_thread_id: "lead" }) };
    db.details.lead = details("lead"); db.details.docs = details("docs");
  } });
  const host = document.body.appendChild(document.createElement("div"));
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const context = { model: f.model, prefs, designs: DESIGNS, updatePrefs: (patch: import("../../../ui-core/src/prefs").PrefChange) => { prefs.value = { ...prefs.value, ...patch(prefs.value) }; }, submitToken: async () => false };
  await act(async () => { render(<App context={context as never} />, host); await settle(f.t, f.db); });
  return { f, host, stop: async () => { await act(async () => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); } };
}

it("never skips a heading level on Conversation, in every inspector tab", async () => {
  const { f, host, stop } = await mount({ route: "conversation", threadId: "lead" });
  try {
    for (const tab of ["decisions", "work", "outputs", "thread"] as const) {
      await act(async () => { f.model.setPanelTab(tab); await settle(f.t, f.db); });
      const seen = outline(host);
      expect(seen.some(heading => heading.level === 1), `the shell's one h1 (${tab})`).toBe(true);
      expect(skips(seen), `heading skips in the ${tab} tab: ${JSON.stringify(seen)}`).toEqual([]);
    }
  } finally { await stop(); }
});

it("never skips a heading level on Inbox and Analytics", async () => {
  for (const route of [{ route: "inbox" as const }, { route: "analytics" as const, threadId: "lead" }]) {
    const { host, stop } = await mount(route);
    try { const seen = outline(host); expect(skips(seen), `${route.route}: ${JSON.stringify(seen)}`).toEqual([]); } finally { await stop(); }
  }
});

it("never skips a heading level in any Settings section, and the SectionNav group labels sit in the outline", async () => {
  const { f, host, stop } = await mount({ route: "settings", section: "appearance" as never });
  try {
    const links = [...host.querySelectorAll<HTMLAnchorElement>("a.secnav-item")].map(link => link.getAttribute("href")!).filter(Boolean);
    expect(links.length).toBeGreaterThan(3);
    for (const href of links) {
      await act(async () => { f.model.applyRoute(parseRoute(href)); await settle(f.t, f.db); });
      const seen = outline(host);
      expect(skips(seen), `${href}: ${JSON.stringify(seen)}`).toEqual([]);
    }
    const labels = [...host.querySelectorAll<HTMLElement>(".secnav-group > .group-label")];
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) expect(label.tagName, "a group label is a level-2 heading under the route's h1").toBe("H2");
  } finally { await stop(); }
});

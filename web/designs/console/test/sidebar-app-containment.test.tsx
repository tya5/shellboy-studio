// @vitest-environment happy-dom
// Left-sidebar containment (#575): the Threads heading and its selection menu belong to the Threads section, never to the whole
// arrangeable region. An App leaf at the first, a middle and the trailing position is a top-level sibling of that section.
import "@preact/signals";
import { signal } from "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { loadPrefs } from "../../../ui-core/src/prefs";
import { DESIGNS } from "../../registry";
import defaultLayout from "../layout/default.json";
import { createLayoutFiles } from "../../../app/layout-files";
import { admitConsoleLayout } from "../layout";
import { App } from "../screens/App";
import { fixtureConversation } from "../../../ui-core/test/fixture";
import { domPublication } from "../../../test-support/dom-publication";

const app = { part: "app", name: "usage", threadId: "lead", params: {}, height: "compact" };
const threadsSection = '[data-sidebar-section="threads"]';
const cases = {
  first: [app, { part: "awaiting" }, { part: "thread-tools" }, { part: "thread-list" }, { part: "remote-thread-list" }],
  middle: [{ part: "awaiting" }, { part: "thread-tools" }, app, { part: "thread-list" }, { part: "remote-thread-list" }],
  last: [{ part: "awaiting" }, { part: "thread-tools" }, { part: "thread-list" }, { part: "remote-thread-list" }, app],
} as const;

it.each(Object.keys(cases) as (keyof typeof cases)[])("keeps an App leaf at the %s position outside the Threads section", async position => {
  const fixture = await fixtureConversation({ nodes: [{ node_id: "one", kind: "user", excerpt: "Only one route" }], ownerResponds: call => !call.command.startsWith("apps.") });
  const host = document.body.appendChild(document.createElement("div"));
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const setPrefs = (patch: Partial<typeof prefs.value>) => { prefs.value = { ...prefs.value, ...patch }; };
  const layoutFiles = createLayoutFiles(undefined, layoutFile => setPrefs({ layoutFile }), admitConsoleLayout);
  const context = { model: fixture.model, prefs, designs: DESIGNS, setPrefs, layoutFiles, submitToken: async () => false };
  const revision = "c".repeat(64);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ version: 1, regions: { ...defaultLayout.regions, leftSidebar: cases[position] } }), { headers: { etag: `"${revision}"` } })));
  try {
    await act(async () => render(<App context={context} />, host));
    const availability = fixture.t.request("apps.availability", call => (call.args as { name: string }).name === "usage");
    await act(() => layoutFiles.select("work", revision));
    const asked = await availability;
    const present = domPublication(host, () => !!host.querySelector('#thread-sidebar section[aria-label="usage"]'));
    try { act(() => fixture.t.ok(asked.id, { installed: true })); await present.promise; } finally { present.dispose(); }
    const sidebar = host.querySelector<HTMLElement>("#thread-sidebar")!;
    const apps = [...sidebar.querySelectorAll<HTMLElement>('section[aria-label="usage"]')];
    expect(apps, "one App slot in the sidebar").toHaveLength(1);
    expect(apps[0]!.closest(threadsSection), "the App is not inside a Threads section").toBeNull();
    const heading = sidebar.querySelector<HTMLElement>("h2#sidebar-thread-list-heading")!;
    expect(sidebar.querySelectorAll("#sidebar-thread-list-heading")).toHaveLength(1);
    expect(heading.tabIndex, "the heading stays a programmatic focus target").toBe(-1);
    const labelled = heading.closest<HTMLElement>(`section${threadsSection}`)!;
    expect(labelled.getAttribute("aria-labelledby")).toBe("sidebar-thread-list-heading");
    // The selection menu starts with the heading, inside the same section.
    expect(heading.parentElement!.closest(threadsSection)).toBe(labelled);
    const sections = [...sidebar.querySelectorAll<HTMLElement>(threadsSection)];
    const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (position === "first") {
      expect(sections).toHaveLength(1);
      expect(before(apps[0]!, labelled)).toBe(true);
    } else if (position === "middle") {
      // The App splits the Threads parts: two runs, the heading with the first run only.
      expect(sections).toHaveLength(2);
      expect(sections[0]).toBe(labelled);
      expect(sections[1]!.hasAttribute("aria-labelledby")).toBe(false);
      expect(sections[1]!.querySelector("h2")).toBeNull();
      expect(before(sections[0]!, apps[0]!) && before(apps[0]!, sections[1]!)).toBe(true);
    } else {
      expect(sections).toHaveLength(1);
      expect(before(labelled, apps[0]!)).toBe(true);
    }
  } finally {
    vi.unstubAllGlobals();
    await act(async () => render(null, host));
    host.remove(); fixture.model.dispose(); fixture.data.stop();
  }
});

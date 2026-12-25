// @vitest-environment happy-dom
// Collapsed left sidebar (#581): the rail shows only the brand, the fixed destinations and the toggle. Every arrangeable part lives in one of
// two region containers, `.side-region` and the pinned App slot, and the rail hides the containers, never a part class. happy-dom does not run
// the container query that draws the rail, so the structure is asserted here, the rail's CSS in design-system.test.ts, and the visible width in the Chrome captures.
import "@preact/signals";
import { signal } from "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { signalArrival } from "../../../test-support/signal-arrival";
import { domPublication } from "../../../test-support/dom-publication";
import { render } from "../../../test/mounted-render";
import { loadPrefs } from "../../../ui-core/src/prefs";
import { DESIGNS } from "../../registry";
import defaultLayout from "../layout/default.json";
import { createLayoutFiles } from "../../../app/layout-files";
import { admitConsoleLayout } from "../layout";
import { App } from "../screens/App";
import { WatchClock, watchBaseline } from "../../../test-support/enrolled-watch";
import { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { fixtureConversation } from "../../../ui-core/test/fixture";

const app = { part: "app", name: "usage", threadId: "lead", params: {}, height: "compact" };
const parts = [{ part: "awaiting" }, { part: "thread-tools" }, { part: "thread-list" }, { part: "remote-thread-list" }];
const layouts = {
  first: [app, ...parts],
  middle: [parts[0]!, parts[1]!, app, parts[2]!, parts[3]!],
  trailing: [...parts, app],
  tabs: [{ container: "tabs", children: [...parts, app] }],
} as const;

it.each(Object.keys(layouts) as (keyof typeof layouts)[])("keeps every region part of a %s App layout in the region containers, collapsed and expanded", async position => {
  const fixture = await fixtureConversation({ nodes: [{ node_id: "one", kind: "user", excerpt: "Only one route" }], ownerResponds: call => !call.command.startsWith("apps.") });
  const host = document.body.appendChild(document.createElement("div"));
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const updatePrefs = (patch: import("../../../ui-core/src/prefs").PrefChange) => { prefs.value = { ...prefs.value, ...patch(prefs.value) }; };
  const layoutFiles = createLayoutFiles(undefined, layoutFile => updatePrefs(() => ({ layoutFile })), admitConsoleLayout);
  const endpoint = "https://enrolled.example";
  const listedId = "enrolled-thread";
  const ready = (page: object) => ({ owner: endpoint, state: "ready", page });
  const owners = new OwnerSwitch(fixture.data.retainedBudget, watchBaseline(endpoint, async (path, args) => {
    if (path === "changes") return new Promise(() => {});
    if (path === "thread-list") return ready({ limit: 50, filters: {}, items: [{ thread_id: listedId, title: "Enrolled Thread", state: "active", has_children: false, awaiting_named_count_exact: true, awaiting_replies_count_exact: true, awaiting_thread_count_exact: true }] });
    if (path === "history" && "thread_id" in args && args.thread_id === listedId) return ready({ thread_id: listedId, revision: 1, total: 1, items: [{ node_id: "saved", kind: "user", excerpt: "Only the enrolled route", selection: { ordinal: 0 } }] });
  }), new WatchClock());
  owners.follow(endpoint);
  owners.enableAwaiting(owners.remote.peek()!);
  const session = owners.session.peek()!;
  const demand = session.data.trackThreadList();
  const listed = signalArrival(() => session.data.threadList.value.acceptedRows?.some(row => row.thread_id === listedId) || undefined);
  const context = { model: fixture.model, owners, prefs, designs: DESIGNS, updatePrefs, layoutFiles, submitToken: async () => false };
  const revision = "e".repeat(64);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ version: 1, regions: { ...defaultLayout.regions, leftSidebar: layouts[position] } }), { headers: { etag: `"${revision}"` } })));
  try {
    await act(async () => render(<App context={context} />, host));
    const availability = fixture.t.request("apps.availability", call => (call.args as { name: string }).name === "usage");
    await act(() => layoutFiles.select("work", revision));
    const asked = await availability;
    const slot = position === "tabs" ? '#thread-sidebar [role="tab"][aria-label="usage"]' : '#thread-sidebar section[aria-label="usage"]';
    const present = domPublication(host, () => !!host.querySelector(slot));
    try { act(() => fixture.t.ok(asked.id, { installed: true })); await present.promise; } finally { present.dispose(); }
    // A tabs container mounts the active page only: open the App page so the App slot is rendered too.
    if (position === "tabs") act(() => host.querySelector<HTMLButtonElement>(slot)!.click());
    await listed.promise;
    const t = fixture.model.t.value;
    const sidebar = host.querySelector<HTMLElement>("#thread-sidebar")!;
    const middle = sidebar.querySelector<HTMLElement>(".side-middle")!;
    const shell = host.querySelector<HTMLElement>(".shell")!;
    const inRegion = (element: Element | null | undefined) => !!element?.closest(".side-region, .shell-app-slots");
    const label = (text: string) => [...sidebar.querySelectorAll("*")].find(element => element.children.length === 0 && element.textContent?.trim() === text);
    const regionParts = () => ({
      "App": sidebar.querySelector('section[aria-label="usage"]'),
      "Threads heading": sidebar.querySelector(".sidehead"),
      "thread-tools": sidebar.querySelector(".side-search"),
      "thread-list": label(t("owners.local")),
      "remote-thread-list": label("enrolled.example"),
      "awaiting": label(t("sidebar.needsYou")),
    });
    // Tabs mount only the active page: check the parts that exist, and that a tab layout still has its container inside the region.
    const check = () => {
      for (const [name, element] of Object.entries(regionParts())) {
        if (position === "tabs" && name !== "App" && !element) continue;
        expect(element, `${name} is rendered`).toBeTruthy();
        expect(inRegion(element), `${name} is inside a region container`).toBe(true);
      }
      expect([...middle.children].filter(child => !child.matches("nav.nav, .side-region")), "only the destinations sit beside the region").toEqual([]);
      for (const container of sidebar.querySelectorAll(".layout-container")) expect(inRegion(container)).toBe(true);
    };
    const pinned = () => sidebar.querySelector<HTMLElement>(".shell-app-slots");
    // Expanded.
    expect(shell.classList.contains("nav-collapsed")).toBe(false);
    check();
    expect(pinned()?.hidden ?? false).toBe(false);
    const before = Object.keys(regionParts()).filter(name => regionParts()[name as keyof ReturnType<typeof regionParts>]);
    // Collapsed: the same parts, in the same containers; the pinned slot is hidden; the rail hides containers (checked on the CSS above).
    act(() => updatePrefs(() => ({ navCollapsed: true })));
    expect(shell.classList.contains("nav-collapsed")).toBe(true);
    check();
    if (position === "trailing") expect(pinned()?.hidden).toBe(true);
    else expect(pinned()).toBeNull();
    // Expanding restores them unchanged.
    act(() => updatePrefs(() => ({ navCollapsed: false })));
    expect(shell.classList.contains("nav-collapsed")).toBe(false);
    check();
    expect(pinned()?.hidden ?? false).toBe(false);
    expect(Object.keys(regionParts()).filter(name => regionParts()[name as keyof ReturnType<typeof regionParts>])).toEqual(before);
  } finally {
    vi.unstubAllGlobals();
    await act(async () => render(null, host));
    listed.dispose(); owners.selectLocal(); demand.close(); session.data.retireReadOwner();
    host.remove(); fixture.model.dispose(); fixture.data.stop();
  }
});

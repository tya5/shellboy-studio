// @vitest-environment happy-dom
// Studio issue 654: one component draws every owner's Thread list. The same facts given through this Studio's adapter
// and through the enrolled Studio's adapter draw the same list; only ids, the owner's name and the controls of a missing
// capability (the row menu) may differ.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import type { ThreadSummary } from "../../../data/src/protocol";
import { childPageKey } from "../../../data/src/store";
import { enrolledTreeHeader } from "../../../data/src/enrolled-tree-wire";
import { WatchClock, watchReady } from "../../../test-support/enrolled-watch";
import { domPublication } from "../../../test-support/dom-publication";
import { signalArrival } from "../../../test-support/signal-arrival";
import type { DesignContext } from "../../../ui-core/src";
import { followEnrolledOwner, OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { loadPrefs } from "../../../ui-core/src/prefs";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { render } from "../../../test/mounted-render";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";
import { buttonAccessibleName } from "./fixtures/accessible-name";

const endpoint = "https://enrolled.example";

it("draws the same facts through both owners' adapters as the same list", async () => {
  const f = await fixtureModel({ route: "inbox", ownerResponds: () => true, unopened: true });
  const t = f.model.t.value;
  const local = (id: string) => f.data.listedRow("main", id);
  const rows = signal<{ roots: readonly ThreadSummary[]; children: readonly ThreadSummary[]; totals?: { count?: number; running?: number } } | undefined>(undefined);
  const ready = (page: object) => ({ owner: endpoint, state: "ready", page });
  let opened = false;
  // The enrolled Studio answers with the facts this Studio's list accepted: a peer that reads trees.
  const owners = new OwnerSwitch(f.data.retainedBudget, async (path, body) => {
    const request = body as Record<string, unknown>;
    if (path === "changes") {
      if (opened) return new Promise(() => {});
      opened = true;
      return { ...watchReady(endpoint, "opening"), [enrolledTreeHeader]: true };
    }
    if (path === "thread-list") return ready({ limit: 50, filters: {}, items: [] });
    if (path !== "thread-tree") return undefined;
    const facts = await signalArrival(() => rows.value).promise;
    if (request.kind === "roots") return ready({ ...request, items: facts.roots });
    if (request.kind === "children") return ready({ ...request, items: request.parent_thread_id === "lead" ? facts.children : [] });
    const totals = request.parent_thread_id === "lead" ? facts.totals : { count: 0, running: 0 };
    return ready({ ...request, total: request.count === "running" ? totals?.running ?? 0 : totals?.count ?? 0 });
  }, new WatchClock());
  const stop = followEnrolledOwner(f.data, owners);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const context: DesignContext = { model: f.model, owners, prefs, designs: DESIGNS, submitToken: async () => false,
    updatePrefs: change => { prefs.value = { ...prefs.value, ...change(prefs.value) }; } };
  const host = document.body.appendChild(document.createElement("div"));
  const level = (name: string) => [...host.querySelectorAll<HTMLElement>('aside section[data-level="1"]')].find(section => section.getAttribute("aria-label") === name)!;
  const band = (name: string) => level(name).querySelector<HTMLElement>(`section[data-level="2"][aria-label="${t("sidebar.all")}"]`);
  const chip = (name: string) => band(name)?.querySelector<HTMLButtonElement>('[role="treeitem"] .thread-item-disclosure button');
  const shown = async (published: () => boolean) => {
    const arrival = domPublication(host, published);
    try { await arrival.promise; } finally { arrival.dispose(); }
  };
  const childRows = (name: string) => band(name)?.querySelectorAll('[role="treeitem"][aria-level="2"]').length ?? 0;
  try {
    await act(async () => { render(<App context={context} />, host); });
    await act(async () => {
      f.t.open();
      f.t.push({ t: "hello", bridge_version: "0.0.1", data_dir: "/temp/owner-a", enrolled_owner: endpoint,
        owner: { state: "connected", info: { protocol_version: 5, instance_id: "i1", capabilities: ["history.window"] } } });
    });
    await signalArrival(() => f.data.listMembership.value.loaded ? true : undefined).promise;
    // Open the enrolled Studio's level by pointer, as a person does.
    const enrolledToggle = level("enrolled.example").querySelector<HTMLButtonElement>("header > button")!;
    await act(async () => { enrolledToggle.click(); });
    // This Studio's parent opens first; its accepted children and totals are then the facts the enrolled Studio gives.
    await shown(() => !!chip(t("owners.local")));
    await act(async () => { chip(t("owners.local"))!.click(); });
    await shown(() => childRows(t("owners.local")) === 2);
    const key = childPageKey("lead", "exclude");
    rows.value = { roots: f.data.listMembership.peek().members!.map(member => local(member.thread_id)!),
      children: f.data.childMembership.peek().get(key)!.rows.map(member => f.data.listedRow(key, member.thread_id)!),
      totals: f.data.childTotals.peek().get(key) };
    await shown(() => !!chip("enrolled.example"));
    await act(async () => { chip("enrolled.example")!.click(); });
    await shown(() => childRows("enrolled.example") === 2);
    // The enrolled Studio reads its scoped totals one at a time; the drawing is compared once they are accepted.
    await shown(() => chip("enrolled.example")?.getAttribute("aria-label") === chip(t("owners.local"))!.getAttribute("aria-label"));
    await act(async () => {});
    expect(buttonAccessibleName(band("enrolled.example")!.querySelector("header > button")!)).toBe(buttonAccessibleName(band(t("owners.local"))!.querySelector("header > button")!));
    expect(drawn(band("enrolled.example")!)).toBe(drawn(band(t("owners.local"))!));
  } finally {
    stop();
    await act(async () => { render(null, host); f.model.dispose(); f.data.stop(); });
    host.remove();
  }
});

/** The band as drawn, without ids, link targets and the row menu: the controls of a capability one owner lacks. */
function drawn(band: HTMLElement): string {
  const copy = band.cloneNode(true) as HTMLElement;
  for (const menu of copy.querySelectorAll("[data-row-action]")) menu.replaceChildren();
  for (const element of [copy, ...copy.querySelectorAll("*")]) {
    for (const name of ["id", "href", "aria-labelledby", "aria-describedby", "aria-controls", "aria-hidden", "for"]) element.removeAttribute(name);
  }
  return copy.outerHTML;
}

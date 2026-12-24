// @vitest-environment happy-dom
// Studio issue 600: the owner level comes only from the bridge's hello. A load, a reconnect or an
// offline enrolled Studio never adds or removes it. Before the hello the list's Loading status stands
// in this Studio's place; the bands and any level arrive together.
import "@preact/signals";
import { effect, signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { flush } from "../../../data/test/harness";
import type { DesignContext } from "../../../ui-core/src";
import { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { loadPrefs } from "../../../ui-core/src/prefs";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { render } from "../../../test/mounted-render";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";
import { accessibleDescription, buttonAccessibleName } from "./fixtures/accessible-name";

const endpoint = "https://enrolled.example";

async function mount(remote: { endpoint?: string; list: "offline" | "pending" }) {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true });
  // An offline enrolled Studio answers no read; a pending one never answers.
  const owners = new OwnerSwitch(f.data.retainedBudget, async path => path === "changes" || remote.list === "pending" ? new Promise(() => {}) : undefined);
  const context: DesignContext = { model: f.model, owners, prefs: signal(loadPrefs({ read: () => null, write() {} }, DESIGNS)), designs: DESIGNS, submitToken: async () => false, setPrefs() {} };
  const host = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(<App context={context} />, host); await flush(); });
  const t = f.model.t.value;
  const hello = (instance: string) => ({ t: "hello" as const, bridge_version: "0.0.1", data_dir: "/temp/owner-a", enrolled_owner: remote.endpoint ?? null,
    owner: { state: "connected" as const, info: { protocol_version: 5, instance_id: instance, capabilities: ["history.window"] } } });
  // What main.ts does: the sidebar follows the hello's enrolled Studio. It starts with the test's first hello, so
  // the mount above is the page before its first hello (the fixture's own hello is not this bridge's).
  let stop = () => {};
  return {
    ...f, owners, host, t,
    /** The bridge's hello names the enrolled Studio (the fixture's first hello is the bridge before #600). */
    async hello() {
      await act(async () => {
        f.t.push(hello("i1"));
        stop = effect(() => { const enrolled = f.data.enrolledOwner.value; if (enrolled !== undefined) owners.follow(enrolled); });
        await flush();
      });
    },
    levels: () => [...host.querySelectorAll<HTMLButtonElement>("section[aria-label] > button[aria-expanded]")].filter(button => button.closest("aside")),
    rows: () => host.querySelectorAll('aside [role="treeitem"]').length,
    bands: () => host.querySelectorAll("aside .tgroup").length,
    loading: () => [...host.querySelectorAll('aside .sidebar-owner-section > .loadrows[role="status"]')].map(e => e.getAttribute("aria-label")),
    async reconnect() {
      act(() => { f.t.drop(); });
      await act(async () => { f.t.open(); f.t.push(hello("i2")); await flush(); });
    },
    async dispose() { stop(); await act(async () => { render(null, host); f.model.dispose(); f.data.stop(); }); host.remove(); },
  };
}

it("draws no owner level with no enrolled Studio; before the hello only the Loading status stands in the list's place", async () => {
  const m = await mount({ list: "offline" });
  try {
    expect(m.levels()).toEqual([]);
    expect(m.rows()).toBe(0);
    expect(m.bands()).toBe(0);
    expect(m.loading()).toEqual([m.t("common.loading")]);
    await m.hello();
    expect(m.loading()).toEqual([]);
    expect(m.levels()).toEqual([]);
    const rows = m.rows();
    expect(rows).toBeGreaterThan(0);
    await m.reconnect();
    expect(m.levels()).toEqual([]);
    expect(m.rows()).toBe(rows);
  } finally { await m.dispose(); }
});

it.each(["offline", "pending"] as const)("keeps both owner levels over a load and a reconnect, with an enrolled Studio that is %s", async list => {
  const m = await mount({ endpoint, list });
  try {
    expect(m.levels()).toEqual([]);
    expect(m.rows()).toBe(0);
    expect(m.bands()).toBe(0);
    expect(m.loading()).toEqual([m.t("common.loading")]);
    await m.hello();
    expect(m.loading()).toEqual([]);
    const [local, remote] = m.levels();
    // The name is the visible owner name; the state is aria-expanded and the action word its description.
    expect(m.levels().map(level => [buttonAccessibleName(level), level.getAttribute("aria-expanded"), accessibleDescription(level)]))
      .toEqual([[m.t("owners.local"), "true", m.t("sidebar.collapse")], ["enrolled.example", "false", m.t("sidebar.expand")]]);
    expect(m.rows()).toBeGreaterThan(0);
    const enrolled = m.owners.remote.peek();
    await m.reconnect();
    // The same value changes nothing: the same owner, so its reads and fold stay.
    expect(m.owners.remote.peek()).toBe(enrolled);
    expect(m.levels()).toEqual([local, remote]);
    // Opening the enrolled Studio shows its own state inside; the level stays where it was.
    await act(async () => { remote!.click(); await flush(); });
    expect(m.levels()).toEqual([local, remote]);
    expect(remote!.getAttribute("aria-expanded")).toBe("true");
  } finally { await m.dispose(); }
});

// @vitest-environment happy-dom
// Studio issue 600: the owner level comes only from the enrolment list. A load, a reconnect or an
// offline enrolled Studio never adds or removes it, and the first paint already has its final form.
import "@preact/signals";
import { signal } from "@preact/signals-core";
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
  let answer!: (value: unknown) => void;
  const enrolment = new Promise(resolve => { answer = resolve; });
  // An offline enrolled Studio answers no read; a pending one never answers.
  const owners = new OwnerSwitch(f.data.retainedBudget, async path => path === "owner" ? enrolment
    : path === "changes" || remote.list === "pending" ? new Promise(() => {}) : undefined);
  const context: DesignContext = { model: f.model, owners, prefs: signal(loadPrefs({ read: () => null, write() {} }, DESIGNS)), designs: DESIGNS, submitToken: async () => false, setPrefs() {} };
  const host = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(<App context={context} />, host); await flush(); });
  const discovered = owners.discover();
  const t = f.model.t.value;
  return {
    ...f, owners, host, t,
    async answerEnrolment() { await act(async () => { answer(remote.endpoint ? { owner: remote.endpoint } : undefined); await discovered; await flush(); }); },
    levels: () => [...host.querySelectorAll<HTMLButtonElement>("section[aria-label] > button[aria-expanded]")].filter(button => button.closest("aside")),
    rows: () => host.querySelectorAll('aside [role="treeitem"]').length,
    async reconnect() {
      act(() => { f.t.drop(); });
      await act(async () => { f.t.open(); f.t.push({ t: "hello", bridge_version: "0.0.1", data_dir: "/temp/owner-a", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i2", capabilities: ["history.window"] } } }); await flush(); });
    },
    async dispose() { await act(async () => { render(null, host); f.model.dispose(); f.data.stop(); }); host.remove(); },
  };
}

it("draws no owner level with no enrolled Studio, and this Studio's rows wait for the enrolment list", async () => {
  const m = await mount({ list: "offline" });
  try {
    expect(m.levels()).toEqual([]);
    expect(m.rows()).toBe(0);
    await m.answerEnrolment();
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
    await m.answerEnrolment();
    const [local, remote] = m.levels();
    // The name is the visible owner name; the state is aria-expanded and the action word its description.
    expect(m.levels().map(level => [buttonAccessibleName(level), level.getAttribute("aria-expanded"), accessibleDescription(level)]))
      .toEqual([[m.t("owners.local"), "true", m.t("sidebar.collapse")], ["enrolled.example", "false", m.t("sidebar.expand")]]);
    expect(m.rows()).toBeGreaterThan(0);
    await m.reconnect();
    expect(m.levels()).toEqual([local, remote]);
    // Opening the enrolled Studio shows its own state inside; the level stays where it was.
    await act(async () => { remote!.click(); await flush(); });
    expect(m.levels()).toEqual([local, remote]);
    expect(remote!.getAttribute("aria-expanded")).toBe("true");
  } finally { await m.dispose(); }
});

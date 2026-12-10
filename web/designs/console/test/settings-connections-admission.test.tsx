// @vitest-environment happy-dom
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { signalArrival } from "../../../test-support/signal-arrival";
import type { Prefs } from "../../../ui-core/src";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";
import { openConnection } from "./connection-navigation";
import { buttonAccessibleName } from "./fixtures/accessible-name";

const facts = (revision: string, source = "stored") => {
  const side = { valid: true, present: true, content_hash: revision, values: { connections: { shared: { base_url: "https://example.invalid" } } } };
  return { settings_precondition: revision, file: side, loaded: { ...side, credential_source: { shared: source } } };
};
const changed = { t: "changed", config_changed: true, thread_ids: [], list: false } as const;

async function mount(lang: "en" | "ja" = "en") {
  const { model, t, data } = await fixtureModel({ route: "settings", section: "connections", lang, capabilities: ["config.edit"], operationEpoch: "a", ownerResponds: () => false });
  const initial = t.calls("config.get").at(-1)!;
  const accepted = signalArrival(() => model.config.read.value.value);
  t.ok(initial.id, facts("A"));
  await accepted.promise;
  const host = document.body.appendChild(document.createElement("div"));
  act(() => render(<App context={{ model, designs: DESIGNS, prefs: signal<Prefs>({ design: "console", theme: "console", lang, weights: { cached: 0.1, output: 5 } }), setPrefs: () => {}, submitToken: async () => true }} />, host));
  openConnection(host, "shared");
  const tr = model.t.value;
  const button = (label: string) => [...host.querySelectorAll("button")].find(node => !node.hidden && buttonAccessibleName(node) === label)!;
  const click = (node: HTMLElement) => act(() => node.click());
  const contains = (text: string) => domPublication(host, () => host.textContent!.includes(text));
  const change = () => {
    const request = t.request("config.get", () => true);
    act(() => t.push({ ...changed, thread_ids: [] }));
    return request;
  };
  const replace = () => {
    const request = t.request("config.get", () => true);
    act(() => t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { instance_id: "i2", operation_epoch: "b", protocol_version: 103, capabilities: ["config.edit"] } } }));
    return request;
  };
  return { t, tr, host, button, click, contains, change, replace, dispose() { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); } };
}

it.each(["en", "ja"] as const)("waits for the exact same-name replacement before sending a fresh file edit (%s)", async lang => {
  const { t, tr, host, replace, dispose } = await mount(lang);
  try {
    const field = () => host.querySelector<HTMLInputElement>(`input[aria-label="${tr("config.conn.base_url")}"]`)!;
    const opening = field();
    act(() => { opening.focus(); opening.value = "https://stale.invalid"; });
    const held = await replace();
    expect(host.textContent).toContain(tr("common.loading"));
    act(() => { opening.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(t.calls("config.set")).toHaveLength(0);
    const ready = domPublication(host, () => field() && !field().disabled && !host.textContent!.includes(tr("common.loading")));
    t.ok(held.id, facts("B", "env"));
    await ready.promise;
    expect(t.calls("config.set")).toHaveLength(0);
    const request = t.request("config.set", () => true);
    act(() => {
      field().blur();
      field().focus();
      field().value = "https://fresh.invalid";
      field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      field().blur();
    });
    const b = await request;
    expect(b.selected_instance).toBe("i2");
    expect(b.args).toEqual({ expected_hash: "B", changes: [{ field: "connections.shared.base_url", value: "https://fresh.invalid" }] });
    expect(t.calls("config.set")).toHaveLength(1);
  } finally { dispose(); }
});

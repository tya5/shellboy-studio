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

const facts = (revision: string, source = "stored", command?: string) => {
  const side = { valid: true, present: true, content_hash: revision, values: { connections: { shared: command ? { kind: "agent", handler: { command: [command] } } : { base_url: "https://example.invalid" } } } };
  return { file: side, loaded: { ...side, credential_source: { shared: source } } };
};
const changed = { t: "changed", config_changed: true, thread_ids: [], list: false } as const;

async function mount(lang: "en" | "ja" = "en", command?: string) {
  const { model, t, data } = await fixtureModel({ route: "settings", section: "connections", lang, capabilities: ["config.edit"], operationEpoch: "a", ownerResponds: () => false });
  const initial = t.calls("config.get").at(-1)!;
  const accepted = signalArrival(() => model.config.read.value.value);
  t.ok(initial.id, facts("A", "stored", command));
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
  const replace = (instance = "i2", epoch = "b") => {
    const request = t.request("config.get", () => true);
    act(() => t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { instance_id: instance, operation_epoch: epoch, protocol_version: 103, capabilities: ["config.edit"] } } }));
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

it("retires the original Command, explicitly reopens the replacement, and shows its Save refusal", async () => {
  const { t, tr, host, button, click, contains, replace, dispose } = await mount("en", "agent-a");
  const command = () => [...host.querySelectorAll("input")].find(input => input.labels?.[0]?.textContent?.includes(tr("agentConnection.command")));
  const type = (value: string) => act(() => {
    command()!.value = value;
    command()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  try {
    type("stale-agent");
    const held = await replace();
    const changed = domPublication(host, () => {
      const reopen = button(tr("agentConnection.reopenCommand"));
      return !!reopen && !reopen.disabled && reopen.getAttribute("aria-disabled") !== "true";
    });
    t.ok(held.id, facts("B", "none", "agent-b"));
    await changed.promise;
    expect(command()).toBeUndefined();
    expect(t.calls("config.set")).toHaveLength(0);
    const reopened = domPublication(host, () => command()?.value === "agent-b");
    click(button(tr("agentConnection.reopenCommand")));
    await reopened.promise;
    type("new-agent");
    const request = t.request("config.set", () => true);
    click(button(tr("agentConnection.save")));
    const call = await request;
    expect(call.selected_instance).toBe("i2");
    expect(call.args).toEqual({ expected_hash: "B", changes: [{ field: "connections.shared.handler.command", value: ["new-agent"] }] });
    const refused = contains("Command update refused");
    t.ownerError(call.id, "config_invalid", "Command update refused");
    await refused.promise;
  } finally { dispose(); }
});

it.each([true, false])("keeps both original settlements visible when the first settlement is A: %s", async firstA => {
  const { t, tr, host, button, click, contains, replace, dispose } = await mount();
  const check = async () => {
    const request = t.request("connection.test", () => true);
    click(button(tr("config.check")));
    return request;
  };
  const accept = async (id: string, instance: string, epoch: string, source: "env" | "none") => {
    const held = await replace(instance, epoch);
    const visible = contains(tr(`config.keyValue.${source}`));
    t.ok(held.id, facts(id, source));
    await visible.promise;
  };
  try {
    const a = await check();
    await accept("B", "i2", "b", "env");
    const b = await check();
    await accept("C", "i3", "c", "none");
    const label = (text: string) => [...host.querySelectorAll("strong")].some(node => node.textContent === "shared" && node.parentElement?.textContent?.includes(text));
    expect([...host.querySelectorAll("strong")].filter(node => node.textContent === "shared")).toHaveLength(2);
    click(button(tr("config.check")));
    expect(t.calls("connection.test")).toHaveLength(2);
    for (const [call, message] of (firstA ? [[a, "Original A refused"], [b, "Original B refused"]] : [[b, "Original B refused"], [a, "Original A refused"]]) as [typeof a, string][]) {
      const settled = contains(message);
      t.ownerError(call.id, "invalid_argument", message);
      await settled.promise;
      expect(label(message)).toBe(true);
    }
    expect(label("Original A refused")).toBe(true);
    expect(label("Original B refused")).toBe(true);
  } finally { dispose(); }
});

it("keeps an expired Clear confirmation until its own Close, even when the replacement menu is usable", async () => {
  const { t, tr, host, button, click, contains, replace, dispose } = await mount();
  const menu = () => button(tr("config.connectionActions", { name: "shared" }));
  try {
    click(menu());
    click(button(tr("config.clearKey")));
    const close = button(tr("common.close"));
    expect(button(tr("config.confirmClear"))).toBeDefined();
    const held = await replace();
    const expired = domPublication(host, () => host.textContent!.includes(tr("config.targetExpired")) && !host.textContent!.includes(tr("common.loading")));
    t.ok(held.id, facts("B"));
    await expired.promise;
    click(menu());
    click(button(tr("config.removeConnection")));
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(button(tr("common.close"))).toBe(close);
    expect(t.calls("credentials.clear")).toHaveLength(0);
    if (menu().getAttribute("aria-expanded") === "true") click(menu());
    click(close);
    expect(document.activeElement).toBe(menu());
    click(menu());
    click(button(tr("config.clearKey")));
    expect(button(tr("config.confirmClear"))).toBeDefined();
    expect(button(tr("common.close"))).not.toBe(close);
  } finally { dispose(); }
});

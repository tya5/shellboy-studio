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

it.each(["en", "ja"] as const)("admits a same-name replacement only after its accepted config arrives (%s)", async lang => {
  const { t, tr, host, button, click, contains, replace, dispose } = await mount(lang);
  try {
    const check = button(tr("config.check"));
    const first = t.request("connection.test", () => true);
    click(check);
    const a = await first;
    expect(a.args).toEqual({ connection: "shared", settings_precondition: "A" });
    const next = await replace();
    expect(button(tr("config.check"))).toBe(check);
    expect(check.getAttribute("aria-disabled")).toBe("true");
    expect(host.textContent).toContain(tr("common.loading"));
    click(check);
    expect(t.calls("connection.test")).toHaveLength(1);
    t.ok(a.id, { ok: true, http_status: 200, models: [] });
    const ready = domPublication(host, () => check.getAttribute("aria-disabled") !== "true");
    t.ok(next.id, facts("B", "env"));
    await ready.promise;
    expect(host.textContent).not.toContain(tr("config.action.ok"));
    expect(host.textContent).toContain(tr("config.keyValue.env"));
    const request = t.request("connection.test", () => true);
    click(check);
    const b = await request;
    expect(b.selected_instance).toBe("i2");
    expect(b.args).toEqual({ connection: "shared", settings_precondition: "B" });
    expect(t.calls("connection.test")).toHaveLength(2);
    const success = contains(tr("config.action.ok"));
    t.ok(b.id, { ok: true, http_status: 200, models: [] });
    await success.promise;
  } finally { dispose(); }
});

it.each([true, false])("keeps an unsent Clear closable on replacement (Confirm owned focus: %s)", async owned => {
  const { t, tr, button, click, contains, change, dispose } = await mount();
  const outside = document.body.appendChild(document.createElement("button"));
  try {
    const opener = button(tr("config.connectionActions", { name: "shared" }));
    click(opener);
    click(button(tr("config.clearKey")));
    const confirm = button(tr("config.confirmClear"));
    expect(document.activeElement).toBe(confirm);
    if (!owned) outside.focus();
    const read = await change();
    const expired = contains(tr("config.targetExpired"));
    t.ok(read.id, facts("replacement", "env"));
    await expired.promise;
    const close = button(tr("common.close"));
    expect(document.activeElement).toBe(owned ? close : outside);
    expect(button(tr("config.confirmClear"))).toBeUndefined();
    expect(t.calls("credentials.clear")).toHaveLength(0);
    click(close);
    expect(document.activeElement).toBe(opener);
  } finally { outside.remove(); dispose(); }
});

it("keeps a sent Clear on its original confirmation after its own publication", async () => {
  const { t, tr, button, click, contains, change, dispose } = await mount();
  try {
    click(button(tr("config.connectionActions", { name: "shared" })));
    click(button(tr("config.clearKey")));
    const request = t.request("credentials.clear", () => true);
    click(button(tr("config.confirmClear")));
    const sent = await request;
    expect(sent.args).toEqual({ connection: "shared", settings_precondition: "A" });
    const read = await change();
    const noKey = contains(tr("config.keyValue.none"));
    t.ok(read.id, facts("after-clear", "none"));
    await noKey.promise;
    const cleared = contains(tr("config.action.cleared"));
    t.ok(sent.id, { connection: "shared", cleared: true, key_source: "none", credentials_path: "/fixture/credentials.toml", changed_by: null });
    await cleared.promise;
    expect(button(tr("common.close"))).toBeDefined();
    expect(t.calls("credentials.clear")).toHaveLength(1);
  } finally { dispose(); }
});

it("refuses a still-open old menu item after replacement and keeps keyboard focus", async () => {
  const { t, tr, host, button, click, change, dispose } = await mount();
  try {
    const opener = button(tr("config.connectionActions", { name: "shared" }));
    opener.focus();
    click(opener);
    const item = button(tr("config.removeConnection"));
    item.focus();
    const read = await change();
    const ready = domPublication(host, () => button(tr("config.check")).getAttribute("aria-disabled") !== "true");
    t.ok(read.id, facts("same-owner-replacement"));
    await ready.promise;
    item.focus();
    act(() => { item.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(host.querySelector("dialog[open]")).toBeNull();
    expect(document.activeElement).toBe(item);
    click(opener);
    click(opener);
    click(button(tr("config.removeConnection")));
    expect(host.querySelector("dialog[open]")).not.toBeNull();
    expect(t.calls("config.set")).toHaveLength(0);
  } finally { dispose(); }
});

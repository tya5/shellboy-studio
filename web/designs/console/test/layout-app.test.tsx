// @vitest-environment happy-dom
import { signal } from "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { domPublication } from "../../../test-support/dom-publication";
import { render } from "../../../test/mounted-render";
import { fixtureModel } from "../../../ui-core/test/fixture";
import type { DesignContext, Prefs } from "../../../ui-core/src";
import type { LayoutApp } from "../../../ui-core/src/layout";
import { DESIGNS } from "../../registry";
import { LayoutAppHost } from "../screens/LayoutApp";

const spec: LayoutApp = { part: "app", name: "usage-monitor", threadId: "lead", height: "compact", params: {period: "week"} };
const url = `/a/${"a".repeat(32)}/index.html`;

it.each(["lead", "other"])("mounts only the accepted App in its exact Thread (%s)", async returnedThread => {
  const {model, data, t} = await fixtureModel();
  const prefs = signal<Prefs>({design: "console", theme: "console", lang: "en", weights: {cached: 0.1, output: 5}});
  const context: DesignContext = {model, prefs, designs: DESIGNS, updatePrefs() {}, submitToken: async () => false};
  const host = document.body.appendChild(document.createElement("div"));
  const request = t.request("apps.open", call => (call.args as {embedded_thread?: string}).embedded_thread === spec.threadId);
  try {
    act(() => render(<LayoutAppHost context={context} spec={spec}/>, host));
    const call = await request;
    expect(call.args).toMatchObject({ name: spec.name, params: spec.params });
    expect(host.querySelector('iframe')).toBeNull();
    const presented = domPublication(host, () => returnedThread === "lead"
      ? !!host.querySelector('iframe[title="Usage monitor"]') : host.textContent!.includes(model.t.value("layout.appUnavailable")));
    try {
      act(() => t.ok(call.id, {name: spec.name, title: "Usage monitor", thread: returnedThread, url, params: spec.params, page: false}));
      await presented.promise;
    } finally { presented.dispose(); }
    const frame = host.querySelector('iframe[title="Usage monitor"]');
    if (returnedThread === "lead") {
      expect(frame?.getAttribute("src")).toBe(url);
      expect(frame?.getAttribute("sandbox")).not.toContain("allow-same-origin");
      act(() => t.push({t: "hello", enrolled_owner: null, bridge_version: "test", owner: {state: "connected", info: {instance_id: "successor", protocol_version: 5, capabilities: []}}}));
      expect(host.querySelector("iframe")).toBeNull();
    } else {
      expect(frame).toBeNull();
      expect(host.textContent).toContain(model.t.value("layout.appUnavailable"));
    }
  } finally {
    act(() => render(null, host)); host.remove(); model.dispose(); data.stop();
  }
});

it("retires exactly the removed slot, including its late replacement, while another frame stays usable", async () => {
  const {model, data, t} = await fixtureModel({ownerResponds: call => !call.command.startsWith("apps.")});
  const prefs = signal<Prefs>({design: "console", theme: "console", lang: "en", weights: {cached: 0.1, output: 5}});
  const context: DesignContext = {model, prefs, designs: DESIGNS, updatePrefs() {}, submitToken: async () => false};
  const other = {...spec, name: "other-app"};
  const replacement = {...spec, name: "late-app"};
  const host = document.body.appendChild(document.createElement("div"));
  const present = (first?: LayoutApp) => act(() => render(<>
    {first && <LayoutAppHost key="first" context={context} spec={first} />}
    <LayoutAppHost key="other" context={context} spec={other} />
  </>, host));
  const callFor = (command: string, name: string) => t.request(command, call => (call.args as {name?: string})?.name === name);
  const sessionUrl = (letter: string) => `/a/${letter.repeat(32)}/index.html`;
  const response = (app: LayoutApp, letter: string) => ({name: app.name, title: app.name, thread: app.threadId, url: sessionUrl(letter), params: app.params, page: false});
  const visible = (name: string) => host.querySelector<HTMLIFrameElement>(`iframe[title="${name}"]`);
  try {
    const opening = callFor("apps.open", spec.name), sibling = callFor("apps.open", other.name);
    present(spec);
    const [one, two] = await Promise.all([opening, sibling]);
    const admitted = domPublication(host, () => !!visible(spec.name) && !!visible(other.name));
    try {
      act(() => { t.ok(one.id, response(spec, "a")); t.ok(two.id, response(other, "b")); });
      await admitted.promise;
    } finally { admitted.dispose(); }
    const retire = callFor("apps.embedded.retire", spec.name), late = callFor("apps.open", replacement.name);
    present(replacement);
    const retired = await retire;
    expect(retired.args).toEqual({name: spec.name, thread: "lead", session: "a".repeat(32)});
    t.ok(retired.id, {});
    const lateOpen = await late;
    const discard = callFor("apps.embedded.retire", replacement.name);
    present();
    t.ok(lateOpen.id, response(replacement, "c"));
    const lateRetired = await discard;
    expect(lateRetired.args).toEqual({name: replacement.name, thread: "lead", session: "c".repeat(32)});
    t.ok(lateRetired.id, {});
    expect(visible(replacement.name)).toBeNull();
    const frame = visible(other.name)!;
    const dispatch = callFor("apps.call", other.name);
    window.dispatchEvent(new MessageEvent("message", {origin: "null", source: frame.contentWindow, data: {shellboy: true, type: "call", id: 7, op: "app.info"}}));
    const relayed = await dispatch;
    expect(relayed.args).toMatchObject({op: "app.info", embedded_session: "b".repeat(32)});
    t.ok(relayed.id, {ok: true, result: {}});
  } finally {
    act(() => render(null, host)); host.remove(); model.dispose(); data.stop();
  }
});

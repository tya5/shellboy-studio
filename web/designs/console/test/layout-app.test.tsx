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
  const context: DesignContext = {model, prefs, designs: DESIGNS, setPrefs() {}, submitToken: async () => false};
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
      act(() => t.push({t: "hello", bridge_version: "test", owner: {state: "connected", info: {instance_id: "successor", protocol_version: 5, capabilities: []}}}));
      expect(host.querySelector("iframe")).toBeNull();
    } else {
      expect(frame).toBeNull();
      expect(host.textContent).toContain(model.t.value("layout.appUnavailable"));
    }
  } finally {
    act(() => render(null, host)); host.remove(); model.dispose(); data.stop();
  }
});

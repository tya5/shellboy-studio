// @vitest-environment happy-dom
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { signalArrival } from "../../../test-support/signal-arrival";
import { render } from "../../../test/mounted-render";
import type { DesignContext, Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { StandaloneApp } from "../screens/StandaloneApp";
import { appTabEntries } from "../screens/AppPane";
import { appDocument } from "../../../ui-core/src/arrangement";

it("opens a sandboxed app from accepted launch values, and does not open it again on an owner change", async () => {
  const { model, t } = await fixtureModel();
  const host = document.body.appendChild(document.createElement("div"));
  const url = location.href;
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model, prefs, designs: DESIGNS, updatePrefs() {}, submitToken: async () => false };
  const params = { project: "North Hall" };
  const request = t.request("apps.open", call => {
    const args = call.args as { name?: string; params?: typeof params };
    return args.name === "board" && args.params?.project === params.project;
  });
  const arrival = signalArrival(() => model.apps.tabs.value.find(tab => tab.name === "board" && tab.params.project === params.project));
  try {
    act(() => render(<StandaloneApp context={context} launch={{ name: "board", query: "project=North%20Hall" }} />, host));
    const call = await request;
    expect(host.querySelector("iframe")).toBeNull();
    await act(async () => {
      t.ok(call.id, { name: "board", title: "Board", url: "/a/fresh/index.html", session: "fresh", params, labels: Object.values(params) });
      await arrival.promise;
    });
    await vi.waitFor(() => expect(host.querySelector("iframe")).not.toBeNull());
    const frame = host.querySelector("iframe")!;
    expect(frame.title).toBe("Board");
    expect(frame.getAttribute("src")).toBe("/a/fresh/index.html");
    expect(frame.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(host.querySelector("a, aside")).toBeNull();
    expect(location.pathname + location.hash).toBe("/standalone/board/#?project=North%20Hall");
    expect(document.head.querySelector('link[rel="manifest"]')?.getAttribute("href")).toBe("/standalone/board/manifest.webmanifest");
    expect(document.head.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.crossOrigin).toBe("use-credentials");
    act(() => t.push({ t: "hello", enrolled_owner: null, bridge_version: "test", owner: { state: "connected", info: { instance_id: "successor", protocol_version: 5, capabilities: [] } } }));
    expect(host.querySelector("iframe")).toBeNull();
    expect(host.textContent).toContain(model.t.value("apps.standaloneRetired"));
    expect(t.calls("apps.open").filter(call => (call.args as { name?: string }).name === "board")).toHaveLength(1);
  } finally {
    act(() => render(null, host));
    host.remove();
    history.replaceState(null, "", url);
    model.dispose();
  }
});

it("opens the accepted app identity in a separate ordinary browser tab from its tab menu", async () => {
  const { model, t } = await fixtureModel({ lang: "ja" });
  const opened = vi.spyOn(window, "open").mockReturnValue(null);
  try {
    const request = t.request("apps.open", packet => (packet.args as { name?: string }).name === "board");
    const opening = model.apps.open("board", "project=North%20Hall");
    t.ok((await request).id, { name: "board", title: "Board", url: "/a/private/index.html", session: "private", params: { project: "North Hall" }, labels: ["North Hall"] });
    const accepted = await opening;
    if (accepted.kind !== "accepted") throw new Error("Expected accepted app");
    const entry = appTabEntries(model, appDocument("board", accepted.tab.query)).find(item => "label" in item && item.label === "単独で開く");
    if (!entry || !("onSelect" in entry)) throw new Error("Expected the standalone entry");
    entry.onSelect?.(null, null);
    expect(opened).toHaveBeenCalledWith("/standalone/board/#?project=North%20Hall", "_blank", "noopener");
  } finally {
    opened.mockRestore();
    model.dispose();
  }
});

it("keeps its loading line through a long cut before it starts, and asks for the token or the sign-in only when Studio says so (#762)", async () => {
  const { model, t } = await fixtureModel({ lang: "en" });
  const host = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model, prefs, designs: DESIGNS, updatePrefs() {}, submitToken: async () => false };
  try {
    act(() => { for (let i = 0; i < 5; i++) t.drop(); });
    act(() => render(<StandaloneApp context={context} launch={{ name: "board", query: undefined }} />, host));
    expect(host.querySelector('[role="status"]')?.textContent).toBe(model.t.value("apps.standaloneLoading"));
    act(() => t.refuse("token"));
    expect(host.querySelector('input[type="password"]')).not.toBeNull();
    act(() => t.refuse("signedOut"));
    expect(host.querySelector('input[type="password"]')).toBeNull();
    expect(host.querySelector('.notice a[href="/"]')?.textContent).toBe(model.t.value("team.signIn"));
  } finally {
    act(() => render(null, host));
    host.remove();
    model.dispose();
  }
});

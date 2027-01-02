// @vitest-environment happy-dom
import { expectSectionAnatomy } from "./fixtures/section-invariant";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { OwnerState } from "../../../data/src/protocol";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { idleScheduler } from "../../../test-support/manual-scheduler";
import { SchedulerContext } from "../system/scheduler-context";
import { SettingsLocations } from "../screens/SettingsLocations";

it.each(["en", "ja"] as const)("uses exact owner facts and hides native actions on remote sessions (%s)", async lang => {
  const { model, data, t } = await fixtureModel({ lang });
  const path = "/owner/private/profile/config.toml";
  const first: OwnerState = { state: "connected", info: { protocol_version: 96, instance_id: "core-a", operation_epoch: "epoch-a",
    capabilities: [], locations: { data_dir: "/owner/private/data", config_path: path } } };
  const host = document.body.appendChild(document.createElement("div"));
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(null, { status: 204 }));
  const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  vi.stubGlobal("fetch", fetch);
  const text = model.t.value;
  const row = () => host.querySelector<HTMLElement>('[data-setting-id="location.config"]')!;
  const action = (label: string) => [...row().querySelectorAll("button")].find(b => b.textContent === label);
  try {
    act(() => {
      t.push({ t: "hello", enrolled_owner: null, bridge_version: "fixture", owner: first, data_dir: "/studio-not-core", reveal_platform: "finder" });
      render(<SchedulerContext.Provider value={idleScheduler}><SettingsLocations model={model} config={{ settingId: "location.config", label: text("set.locationsConfig") }}
        data={{ settingId: "location.data", label: text("set.locationsData") }} /></SchedulerContext.Provider>, host);
    });
    expectSectionAnatomy(host, 1);
    const disclosure = row().querySelector<HTMLButtonElement>(`[aria-label="${path}"]`)!;
    expect(disclosure.getAttribute("aria-expanded")).toBe("false");
    act(() => disclosure.click());
    expect(disclosure.getAttribute("aria-expanded")).toBe("true");
    expect(disclosure.querySelector(".location-full")?.textContent).toBe(path);
    act(() => action(text("set.locationsCopy"))!.click());
    expect(copy).toHaveBeenCalledWith(path);
    act(() => action(text("set.locationsReveal"))!.click());
    expect(fetch).toHaveBeenCalledWith("/location-reveal", expect.objectContaining({
      body: JSON.stringify({ instance: "core-a", epoch: "epoch-a", kind: "configuration" }),
    }));
    act(() => t.push({ t: "hello", enrolled_owner: null, bridge_version: "fixture", owner: first, reveal_platform: null }));
    expect(action(text("set.locationsReveal"))).toBeUndefined();
    expect(action(text("set.locationsCopy"))).toBeDefined();
    const unavailable = vi.spyOn(navigator, "clipboard", "get").mockReturnValue(undefined as unknown as Clipboard);
    try {
      act(() => action(text("set.locationsCopy"))!.click());
      expect(row().textContent).toContain(text("output.copyFailed"));
    } finally { unavailable.mockRestore(); }
    act(() => t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: {
      protocol_version: 96, instance_id: "core-b", capabilities: [],
    } } }));
    expect(row().textContent).toContain(text("common.loading"));
    act(() => t.push({ t: "owner", event: "connected", owner: { state: "connected", info: {
      protocol_version: 96, instance_id: "core-b", capabilities: [], locations: { data_dir: null, config_path: null },
    } } }));
    expect(row().textContent).toContain(text("common.notReported"));
    expect(row().querySelector("button")).toBeNull();
    expect(host.textContent).not.toContain("/studio-not-core");
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); vi.unstubAllGlobals(); copy.mockRestore(); }
});

it("admits the replacement's reveal and ignores the retired settlement", async () => {
  const { model, data, t } = await fixtureModel({ lang: "en" });
  const owner = (instance: string): OwnerState => ({ state: "connected", info: {
    protocol_version: 96, instance_id: instance, operation_epoch: `${instance}.0`, capabilities: [],
    locations: { config_path: "/same/config.toml", data_dir: null },
  } });
  const host = document.body.appendChild(document.createElement("div"));
  function heldResponse() {
    let resolve!: (value: Response) => void;
    const promise = new Promise<Response>(accept => { resolve = accept; });
    return { promise, resolve };
  }
  const first = heldResponse();
  const second = heldResponse();
  const fetch = vi.fn<typeof globalThis.fetch>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  vi.stubGlobal("fetch", fetch);
  const button = () => [...host.querySelectorAll("button")].find(b => b.textContent === "Show in folder")!;
  try {
    act(() => {
      t.push({ t: "hello", enrolled_owner: null, bridge_version: "fixture", owner: owner("old"), reveal_platform: "finder" });
      render(<SettingsLocations model={model} config={{ settingId: "location.config", label: "Configuration file" }}
        data={{ settingId: "location.data", label: "Data folder" }} />, host);
    });
    act(() => button().click());
    act(() => t.push({ t: "owner", event: "restarted", owner: owner("replacement") }));
    act(() => button().click());
    expect(fetch.mock.calls.map(([, request]) => JSON.parse(String(request?.body)).instance)).toEqual(["old", "replacement"]);
    await act(async () => { first.resolve(new Response(null, { status: 502 })); await first.promise; });
    expect(host.textContent).not.toContain("Could not show");
    act(() => button().click());
    expect(fetch).toHaveBeenCalledTimes(2);
    await act(async () => { second.resolve(new Response(null, { status: 204 })); await second.promise; });
    expect([...host.querySelectorAll('[role="status"]')].map(node => node.textContent).find(Boolean)).toBe("Shown in folder");
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); vi.unstubAllGlobals(); }
});

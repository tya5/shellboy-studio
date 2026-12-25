// @vitest-environment happy-dom
import { WatchClock } from "../../../test-support/enrolled-watch";

// Studio issue 609: the Awaiting section of an enrolled Studio stands below the Thread tools, so its arrival with the
// first hello moves nothing already drawn. A layout that omits it gets it after the tools; an authored place is kept.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { flush } from "../../../data/test/harness";
import type { DesignContext } from "../../../ui-core/src";
import { followEnrolledOwner, OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { loadPrefs } from "../../../ui-core/src/prefs";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { render } from "../../../test/mounted-render";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";
import { admitConsoleLayout, defaultConsoleLayout } from "../layout";
import defaultLayout from "../layout/default.json";

it("keeps the Thread tools and everything above them in place when the first hello brings the Awaiting section", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true, unopened: true });
  const owners = new OwnerSwitch(f.data.retainedBudget, async path => path === "changes" ? new Promise(() => {}) : undefined, new WatchClock());
  const stop = followEnrolledOwner(f.data, owners);
  const context: DesignContext = { model: f.model, owners, prefs: signal(loadPrefs({ read: () => null, write() {} }, DESIGNS)), designs: DESIGNS, submitToken: async () => false, updatePrefs() {} };
  const host = document.body.appendChild(document.createElement("div"));
  const t = f.model.t.value;
  const side = () => host.querySelector("aside")!;
  const search = () => side().querySelector<HTMLInputElement>(`input[aria-label="${t("threads.search")}"]`)!;
  const awaiting = () => [...side().querySelectorAll("button")].find(el => el.getAttribute("aria-label") === t("sidebar.needsYou"));
  // Everything drawn up to and including the tools, in document order.
  const upToTools = () => { const all = [...side().querySelectorAll("*")]; return all.slice(0, all.indexOf(search()) + 1); };
  try {
    await act(async () => { render(<App context={context} />, host); await flush(); });
    const before = upToTools();
    expect(awaiting()).toBeUndefined();
    await act(async () => {
      f.t.open();
      f.t.push({ t: "hello", bridge_version: "0.0.1", data_dir: "/temp/owner-a", enrolled_owner: "https://enrolled.example",
        owner: { state: "connected", info: { protocol_version: 5, instance_id: "i1", capabilities: ["history.window"] } } });
      await flush();
    });
    expect(awaiting()).toBeDefined();
    expect(upToTools()).toEqual(before);
    expect(search().compareDocumentPosition(awaiting()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  } finally {
    stop();
    await act(async () => { render(null, host); f.model.dispose(); f.data.stop(); });
    host.remove();
  }
});

it.each([
  ["the bundled layout", defaultLayout.regions.leftSidebar, ["thread-tools", "awaiting", "thread-list", "remote-thread-list"]],
  ["a layout without it", [{ part: "thread-list" }, { part: "thread-tools" }], ["thread-list", "remote-thread-list", "thread-tools", "awaiting"]],
  ["a layout with it first", [{ part: "awaiting" }, { part: "thread-tools" }, { part: "thread-list" }], ["awaiting", "thread-tools", "thread-list", "remote-thread-list"]],
])("places the Awaiting section: %s", (_, leftSidebar, expected) => {
  const result = admitConsoleLayout(JSON.stringify({ ...defaultLayout, regions: { ...defaultLayout.regions, leftSidebar } }));
  expect(result.ok && result.layout.leftSidebar).toEqual(expected);
  if (leftSidebar === defaultLayout.regions.leftSidebar) expect(defaultConsoleLayout.leftSidebar).toEqual(expected);
});

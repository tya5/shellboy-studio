// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { idleScheduler } from "../../../test-support/manual-scheduler";
import { ShellboyData } from "../../../data/src";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { FakeTransport } from "../../../data/test/harness";
import { AppModel, loadPrefs, noPending, type DesignContext } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { SettingsView } from "../screens/SettingsView";
import { SectionLayoutContext } from "../system/components/SectionNav";
import { OverlayHost } from "../system/components/OverlayHost";
import { buttonAccessibleName } from "./fixtures/accessible-name";

it.each([
  { section: "general", name: "proxy / chat-model" },
  { section: "index", name: "proxy / embedding-model" },
] as const)("shows a decorative picker cue only on the editable $section model value", ({ section, name }) => {
  const transport = new FakeTransport();
  const data = new ShellboyData({ transport, retainedBudget: new RetainedBudget() });
  const model = new AppModel({ data, pending: noPending, scheduler: idleScheduler });
  const context: DesignContext = { model, designs: DESIGNS, prefs: signal(loadPrefs({ read: () => null, write() {} }, DESIGNS)), setPrefs() {}, submitToken: async () => false };
  const host = document.body.appendChild(document.createElement("div"));
  const side = { present: true, contentHash: "accepted", redacted: [], values: {
    default_connection: "proxy", default_model: "chat-model", embedding: { connection: "proxy", model: "embedding-model" }, connections: { proxy: {} },
  } };
  const show = (valid: boolean) => act(() => {
    model.config.read.value = { loading: false, error: undefined, value: {
      path: undefined, loaded: side, file: { ...side, valid, error: undefined }, credentialSet: {}, differs: false, differing: undefined, restartAll: false,
    } };
    render(<OverlayHost><SectionLayoutContext.Provider value={{ ...context, narrow: false, t: model.t.value }}>
      <SettingsView context={context} />
    </SectionLayoutContext.Provider></OverlayHost>, host);
  });
  const trigger = () => [...host.querySelectorAll('button[aria-haspopup="dialog"]')].find(button => buttonAccessibleName(button as HTMLButtonElement) === name);
  try {
    data.start();
    transport.open();
    transport.push({ t: "hello", bridge_version: "0.0.1", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i1", capabilities: ["config.edit"] } } });
    model.applyRoute({ view: "settings", section });
    show(true);
    expect(trigger()?.getAttribute("aria-expanded")).toBe("false");
    expect(trigger()?.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    show(false);
    expect(trigger()).toBeUndefined();
    expect(host.textContent).toContain(name.split(" / ")[1]);
  } finally {
    act(() => render(null, host));
    host.remove();
    model.dispose();
    data.stop();
  }
});

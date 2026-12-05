// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { idleScheduler } from "../../../test-support/manual-scheduler";
import { ShellboyData, WebSocketTransport } from "../../../data/src";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { AppModel, loadPrefs, noPending, type DesignContext } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { SettingsScreen } from "../screens/SettingsView";
import { SectionLayoutContext } from "../system/components/SectionNav";
import { OverlayHost } from "../system/components/OverlayHost";
import { buttonAccessibleName } from "./fixtures/accessible-name";

it.each([
  { section: "general", value: "chat-model", settingId: "default_model" },
  { section: "index", value: "embedding-model", settingId: "embedding.model" },
] as const)("shows a decorative picker cue only on the editable $section model value", ({ section, value, settingId }) => {
  const transport = new WebSocketTransport({ url: "ws://unused.invalid", createSocket() { throw new Error("Settings witness must not connect"); } });
  const data = new ShellboyData({ transport, retainedBudget: new RetainedBudget() });
  const model = new AppModel({ data, pending: noPending, scheduler: idleScheduler });
  const context: DesignContext = { model, designs: DESIGNS, prefs: signal(loadPrefs({ read: () => null, write() {} }, DESIGNS)), setPrefs() {}, submitToken: async () => false };
  const host = document.body.appendChild(document.createElement("div"));
  const side = { present: true, contentHash: "accepted", redacted: [], values: {
    default_connection: "proxy", default_model: "chat-model", embedding: { connection: "proxy", model: "embedding-model" }, connections: { proxy: {} },
  } };
  const show = (canEdit: boolean) => act(() => {
    model.config.read.value = { loading: false, error: undefined, value: {
      path: undefined, loaded: side, file: { ...side, valid: true, error: undefined }, credentialSet: {}, differs: false, differing: undefined, restartAll: false,
    } };
    render(<OverlayHost><SectionLayoutContext.Provider value={{ ...context, narrow: false, t: model.t.value }}>
      <SettingsScreen context={context} canEdit={canEdit} />
    </SectionLayoutContext.Provider></OverlayHost>, host);
  });
  const row = () => host.querySelector(`[data-setting-id="${settingId}"]`);
  const cue = '.btn-picker-value-cue[aria-hidden="true"]';
  try {
    model.applyRoute({ view: "settings", section });
    show(true);
    const button = [...(row()?.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="dialog"]') ?? [])]
      .find(button => buttonAccessibleName(button) === `proxy / ${value}`);
    expect(button?.getAttribute("aria-expanded")).toBe("false");
    expect(button?.querySelector(cue)).toBeTruthy();
    show(false);
    expect(row()?.querySelector("dd")?.textContent).toContain(value);
    expect(row()?.querySelector("button")).toBeNull();
    expect(row()?.querySelector(cue)).toBeNull();
  } finally {
    act(() => render(null, host));
    host.remove();
    model.dispose();
    data.stop();
  }
});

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
] as const)("offers a picker only for the editable $section model value", ({ section, value, settingId }) => {
  const transport = new WebSocketTransport({ url: "ws://unused.invalid", createSocket() { throw new Error("Settings witness must not connect"); } });
  const data = new ShellboyData({ ownerContext: { endpoint: "test" }, connect: () => transport, retainedBudget: new RetainedBudget() });
  const model = new AppModel({ data, pending: noPending, scheduler: idleScheduler });
  const context: DesignContext = { model, designs: DESIGNS, prefs: signal(loadPrefs({ read: () => null, write() {} }, DESIGNS)), updatePrefs() {}, submitToken: async () => false };
  const host = document.body.appendChild(document.createElement("div"));
  const side = { present: true, contentHash: "accepted", redacted: [], values: {
    default_connection: "proxy", default_model: "chat-model", embedding: { connection: "proxy", model: "embedding-model" }, connections: { proxy: {} },
  } };
  // The picker follows the file's validity; the page's write authority only holds it (Studio issue 676).
  const show = (valid: boolean) => act(() => {
    model.config.read.value = { loading: false, error: undefined, value: {
      path: undefined, loaded: side, file: { ...side, valid, error: undefined }, credentialSet: {}, differs: false, differing: undefined, restartAll: false,
    } };
    render(<OverlayHost><SectionLayoutContext.Provider value={{ ...context, narrow: false, t: model.t.value }}>
      <SettingsScreen context={context} canEdit shortcutAvailability={{ offered: new Set(), sidebar: false, conversation: false, panel: false }} />
    </SectionLayoutContext.Provider></OverlayHost>, host);
  });
  const row = () => host.querySelector(`[data-setting-id="${settingId}"]`);
  const picker = () => [...(row()?.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="dialog"]') ?? [])]
    .find(button => buttonAccessibleName(button) === `proxy / ${value}`);
  try {
    model.applyRoute({ view: "settings", section });
    show(true);
    expect(picker()?.getAttribute("aria-expanded")).toBe("false");
    show(false);
    expect(row()?.textContent).toContain(value);
    expect(picker()).toBeUndefined();
  } finally {
    act(() => render(null, host));
    host.remove();
    model.dispose();
    data.stop();
  }
});

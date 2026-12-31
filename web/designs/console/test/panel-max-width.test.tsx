// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { loadPrefs } from "../../../ui-core/src/prefs";
import { DESIGNS } from "../../registry";
import { createLayoutFiles } from "../../../app/layout-files";
import { admitConsoleLayout } from "../layout";
import { App } from "../screens/App";
import { CONVERSATION_MIN_WIDTH, DOCK_MIN_APP_WIDTH, SHELL_RAIL_WIDTH, shellWidths } from "../system/layout";
import { publicConversationFixture } from "./conversation-fixture";

const open = { appWidth: 1920, sidebarCollapsed: false, rightPanel: "expanded" as const };

it("derives the conversation minimum from the default panels at the docking width", () => {
  expect(CONVERSATION_MIN_WIDTH).toBe(580);
});

it("lets the right panel pass 480px and stops at app width minus sidebar minus the conversation minimum", () => {
  const { right } = shellWidths({ sidebarWidth: 260, rightPanelWidth: 340 }, open);
  expect(right.max).toBe(1920 - 260 - CONVERSATION_MIN_WIDTH);
  expect(right.max).toBeGreaterThan(480);
});

it("lets the sidebar pass 420px and stops at app width minus right panel minus the conversation minimum", () => {
  const { sidebar } = shellWidths({ sidebarWidth: 260, rightPanelWidth: 340 }, open);
  expect(sidebar.max).toBe(1920 - 340 - CONVERSATION_MIN_WIDTH);
  expect(sidebar.max).toBeGreaterThan(420);
});

it("counts a collapsed pane as its rail and an absent or undocked right panel as nothing", () => {
  expect(shellWidths({}, { ...open, sidebarCollapsed: true }).right.max).toBe(1920 - SHELL_RAIL_WIDTH - CONVERSATION_MIN_WIDTH);
  expect(shellWidths({}, { ...open, rightPanel: "collapsed" }).sidebar.max).toBe(1920 - SHELL_RAIL_WIDTH - CONVERSATION_MIN_WIDTH);
  expect(shellWidths({}, { ...open, rightPanel: "absent" }).sidebar.max).toBe(1920 - CONVERSATION_MIN_WIDTH);
  expect(shellWidths({}, { ...open, appWidth: DOCK_MIN_APP_WIDTH - 1 }).sidebar.max).toBe(DOCK_MIN_APP_WIDTH - 1 - CONVERSATION_MIN_WIDTH);
});

it("shows a saved width that no longer fits clamped and keeps the saved value", async () => {
  const fixture = await publicConversationFixture({ nodes: [{ node_id: "n", kind: "user", excerpt: "hello" }] });
  const host = document.body.appendChild(document.createElement("div"));
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) { return this.classList.contains("app") ? 1300 : 0; });
  const saved = { sidebarWidth: 700, rightPanelWidth: 900 };
  const prefs = signal(loadPrefs({ read: () => JSON.stringify({ theme: "console", ...saved }), write() {} }, DESIGNS));
  const updatePrefs = (patch: import("../../../ui-core/src/prefs").PrefChange) => { prefs.value = { ...prefs.value, ...patch(prefs.value) }; };
  const layoutFiles = createLayoutFiles(undefined, layoutFile => updatePrefs(() => ({ layoutFile })), admitConsoleLayout);
  const context = { model: fixture.model, prefs, designs: DESIGNS, updatePrefs, layoutFiles, submitToken: async () => false };
  try {
    await act(async () => render(<App context={context} />, host));
    const shell = host.querySelector<HTMLElement>(".shell")!;
    const sidebar = Number.parseFloat(shell.style.getPropertyValue("--size-sidebar"));
    const right = Number.parseFloat(shell.style.getPropertyValue("--size-right-panel"));
    expect(sidebar).toBeLessThan(700);
    expect(sidebar + right + CONVERSATION_MIN_WIDTH).toBeLessThanOrEqual(1300);
    expect(prefs.value).toMatchObject(saved);
  } finally {
    width.mockRestore();
    act(() => render(null, host)); host.remove(); fixture.model.dispose(); fixture.data.stop();
  }
});

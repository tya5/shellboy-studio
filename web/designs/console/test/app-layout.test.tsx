// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { loadPrefs } from "../../../ui-core/src/prefs";
import { DESIGNS } from "../../registry";
import defaultLayout from "../layout/default.json";
import { App } from "../screens/App";
import { publicConversationFixture } from "./conversation-fixture";

const custom = { ...defaultLayout, regions: { ...defaultLayout.regions,
  leftSidebar: [...defaultLayout.regions.leftSidebar].reverse(),
  rightSidebar: [{container: "tabs", children: [{part: "thread"}, {part: "decisions"}, {part: "activity"}]}],
} };

it.each(["console", "light", "terminal"])("uses one layout binding and keeps the theme on whole-file rejection and reset (%s)", async theme => {
  const fixture = await publicConversationFixture({nodes:[{node_id:"launch", kind:"user", excerpt:"Review the launch checklist"}]});
  const host = document.body.appendChild(document.createElement("div"));
  const prefs = signal(loadPrefs({ read: () => JSON.stringify({theme, layout: JSON.stringify(custom)}), write() {} }, DESIGNS));
  const settings = { model: fixture.model, prefs, designs: DESIGNS, setPrefs: (patch: Partial<typeof prefs.value>) => { prefs.value = {...prefs.value, ...patch}; }, submitToken: async () => false };
  const t = fixture.model.t.value;
  const defaultTabs = [t("panel.tab.decisions"), t("panel.tab.work"), t("panel.tab.thread")];
  const tabNames = () => [...host.querySelectorAll(`[role="tablist"][aria-label="${t("panel.title")}"] [role="tab"]`)]
    .map(tab => tab.getAttribute("aria-label") ?? tab.textContent?.trim());
  const searchPrecedesThreads = () => {
    const sidebar = host.querySelector(`aside[aria-label="${t("threads.title")}"]`)!;
    const search = sidebar.querySelector(`input[aria-label="${t("threads.search")}"]`)!;
    const threads = sidebar.querySelector('[role="tree"]')!;
    return !!(search.compareDocumentPosition(threads) & Node.DOCUMENT_POSITION_FOLLOWING);
  };
  const resetInStatus = () => [...host.querySelectorAll<HTMLButtonElement>('[role="status"] button')]
    .find(button => (button.getAttribute("aria-label") ?? button.textContent?.trim()) === t("layout.reset"));
  try {
    await act(async () => render(<App context={settings} />, host));
    expect(tabNames()).toEqual([t("panel.tab.thread"), t("panel.tab.decisions"), t("panel.tab.work")]);
    expect(searchPrecedesThreads()).toBe(false);
    expect(resetInStatus()).toBeUndefined();
    const unsupported = {...custom, regions: {...custom.regions, footer: [{part: "app"}]}};
    act(() => settings.setPrefs({layout: JSON.stringify(unsupported)}));
    expect(tabNames()).toEqual(defaultTabs);
    expect(searchPrecedesThreads()).toBe(true);
    const reset = resetInStatus();
    expect(reset).toBeDefined();
    act(() => reset!.click());
    expect(resetInStatus()).toBeUndefined();
    expect(tabNames()).toEqual(defaultTabs);
    expect(searchPrecedesThreads()).toBe(true);
    expect(prefs.value).toMatchObject({theme, design: "console", layout: undefined});
  } finally {
    act(() => render(null, host)); host.remove(); fixture.model.dispose(); fixture.data.stop();
  }
});

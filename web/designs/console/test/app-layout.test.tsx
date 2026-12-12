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
const defaultTabs = ["decisions", "work", "thread"];

it.each(["console", "light", "terminal"])("uses one layout binding and keeps the theme on whole-file rejection and reset (%s)", async theme => {
  const fixture = await publicConversationFixture({nodes:[{node_id:"launch", kind:"user", excerpt:"Review the launch checklist"}]});
  const host = document.body.appendChild(document.createElement("div"));
  const prefs = signal(loadPrefs({ read: () => JSON.stringify({theme, layout: JSON.stringify(custom)}), write() {} }, DESIGNS));
  const settings = { model: fixture.model, prefs, designs: DESIGNS, setPrefs: (patch: Partial<typeof prefs.value>) => { prefs.value = {...prefs.value, ...patch}; }, submitToken: async () => false };
  const tabs = () => [...host.querySelectorAll('[data-panel-root] [role="tab"]')].map(node => node.id);
  const sidebarBefore = () => [...host.querySelector('#thread-sidebar .side-list')!.parentElement!.children].find(node => node.matches('.side-list, .side-search'))?.className;
  const tabIds = (parts: readonly string[]) => parts.map(id => `panel-tab-${id}`);
  try {
    await act(async () => render(<App context={settings} />, host));
    expect(tabs()).toEqual(tabIds(["thread", "decisions", "work"]));
    expect(sidebarBefore()).toBe("side-list");
    expect(host.querySelector('.notice-banner')).toBeNull();
    const unsupported = {...custom, regions: {...custom.regions, footer: [{part: "app"}]}};
    act(() => settings.setPrefs({layout: JSON.stringify(unsupported)}));
    expect(tabs()).toEqual(tabIds(defaultTabs));
    expect(sidebarBefore()).toBe("side-search");
    const notice = host.querySelector('.app > .notice-banner');
    expect(notice?.textContent).toContain('this design does not support the requested arrangement');
    act(() => notice!.querySelector('button')!.click());
    expect(host.querySelector('.notice-banner')).toBeNull();
    expect(tabs()).toEqual(tabIds(defaultTabs));
    expect(prefs.value).toMatchObject({theme, design: "console", layout: undefined});
  } finally {
    act(() => render(null, host)); host.remove(); fixture.model.dispose(); fixture.data.stop();
  }
});

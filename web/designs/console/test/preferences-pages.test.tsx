// @vitest-environment happy-dom
// A phone tab loads its folds from the shared store and writes one fold on top of the stored value (Studio issue 611).
import "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { summary, details, settle } from "../../../data/test/harness";
import { fixtureModel } from "../../../ui-core/test/fixture";
import type { DesignContext } from "../../../ui-core/src";
import { loadPrefs, Preferences } from "../../../ui-core/src/prefs";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

it("a phone tab loads its closed band from the store and writes the band it opens over the stored value", async () => {
  let saved = JSON.stringify({ theme: "light", sidebarWidth: 300, sidebarClosedBands: ["archive", "all"] });
  const store = { read: () => saved, write(value: string) { saved = value; } };
  const preferences = new Preferences(store, DESIGNS);
  const f = await fixtureModel({ route: "inbox", unreadPreferences: preferences.unreadMarks(() => true), configure(db) {
    db.threads = { lead: summary("lead") };
    db.details.lead = details("lead");
  } });
  const host = document.createElement("div"); document.body.append(host);
  const style = document.createElement("style"); style.textContent = ".shell{--thread-sidebar-mode:drawer}"; document.head.append(style);
  const context: DesignContext = { model: f.model, prefs: preferences.value, designs: DESIGNS, submitToken: async () => false,
    updatePrefs: change => preferences.update(change) };
  try {
    await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
    await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Open thread list"]')!.click(); await settle(f.t, f.db); });
    const toggle = host.querySelector<HTMLButtonElement>('section[aria-label="All"] .tgroup-toggle');
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    // Another page of the origin wrote a width meanwhile; this page's write keeps it.
    saved = JSON.stringify({ ...JSON.parse(saved), rightPanelWidth: 420 });
    await act(async () => { toggle!.click(); await settle(f.t, f.db); });
    expect(host.querySelector('section[aria-label="All"] .tgroup-toggle')?.getAttribute("aria-expanded")).toBe("true");
    expect(loadPrefs(store, DESIGNS)).toMatchObject({ theme: "light", sidebarWidth: 300, rightPanelWidth: 420, sidebarClosedBands: ["archive"] });
  } finally { render(null, host); host.remove(); style.remove(); f.model.dispose(); f.data.stop(); }
});

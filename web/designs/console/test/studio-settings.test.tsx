// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerFrame } from "../../../data/src";
import { connected } from "../../../data/test/harness";
import { LANGS } from "../../../ui-core/src/i18n";
import { userGuide } from "../../../ui-core/src/guide-links";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { domPublication } from "../../../test-support/dom-publication";
import { SectionLayoutContext } from "../system/components/SectionNav";
import { SettingsView } from "../screens/SettingsView";
import { createUpdatePreference } from "../../../app/update-preference";
import type { DesignContext, Prefs } from "../../../ui-core/src";
import pack from "../../../package.json?raw";

const release = (JSON.parse(pack) as { version: string }).version;
const host = document.createElement("div");
afterEach(() => { act(() => render(null, host)); vi.unstubAllGlobals(); });

type Hello = Extract<ServerFrame, { t: "hello" }>;
const hello = (facts: Partial<Hello>): Hello => ({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/data", listen: "127.0.0.1:8751", owner: connected, ...facts });
const updates = { enabled: true, version: null };
const DEPENDENT = ["Startup and quit", "Updates", "Open on a phone", "Remote access"];
const installations: [string, Partial<Hello>, string[]][] = [
  ["terminal", {}, ["Open on a phone", "Remote access"]],
  ["desktop app", { desktop: true, login_startup: true, release_notice: updates }, ["Startup and quit", "Updates", "Remote access"]],
  ["desktop app without login registration", { desktop: true, release_notice: updates }, ["Startup and quit", "Updates", "Remote access"]],
  ["Team member", { owner_mark: "a".repeat(64) }, []],
];

async function open(lang: "en" | "ja" = "en") {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url === "/pairing" ? { hosts: [] } : { state: "off", refused: false })));
  const f = await fixtureModel({ route: "settings", section: "studio", lang, unopened: true });
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: [], prefs, updatePrefs() {}, submitToken: async () => true, updates: createUpdatePreference(f.data) };
  act(() => render(<SectionLayoutContext.Provider value={{ ...context, t: f.model.t.value, narrow: false }}><SettingsView context={context} sidebarAvailable /></SectionLayoutContext.Provider>, host));
  return f;
}
const card = (name: string) => host.querySelector(`[data-section][aria-label="${name}"]`);
const guide = (name: string) => host.querySelector(`a[aria-label="${name}"]`)?.getAttribute("href");

describe("Settings > Studio", () => {
  it.each(installations)("decides the cards of a %s with the first message, for good", async (_, facts, expected) => {
    const f = await open();
    const decided = () => {
      expect(DEPENDENT.filter(card)).toEqual(expected);
      expect(host.querySelector('[data-setting-id="studio.startup"]') !== null).toBe(facts.login_startup === true);
    };
    expect(DEPENDENT.filter(card)).toEqual([]);
    act(() => { f.t.open(); f.t.push(hello(facts)); });
    decided();
    act(() => f.t.drop());
    decided();
  });

  it("says there is no phone host only when Studio has answered so, and keeps saying it while it asks again", async () => {
    const f = await open();
    const shared = fetch, answers: ((reply: Response) => void)[] = [];
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => url === "/pairing" && (init?.method ?? "GET") === "GET"
      ? new Promise<Response>(resolve => { answers.push(resolve); }) : shared(url, init));
    const none = () => card("Open on a phone")!.querySelector('[data-section-slot="empty"]')?.textContent;
    act(() => { f.t.open(); f.t.push(hello({})); });
    expect(none()).toBeUndefined();
    const answered = domPublication(host, () => none() === "None");
    try {
      answers[0]!(Response.json({ hosts: [] }));
      await answered.promise;
    } finally { answered.dispose(); }
    act(() => { void f.model.loadPairingHosts(); });
    expect(answers).toHaveLength(2);
    expect(none()).toBe("None");
  });

  it.each(LANGS)("opens the guide of the built release (%s)", async lang => {
    const f = await open(lang);
    const t = f.model.t.value, title = () => [...host.querySelectorAll<HTMLAnchorElement>(".page-header a")].find(link => link.textContent === t("userGuide.title"))?.getAttribute("href");
    expect(title()).toBe(userGuide(lang));
    act(() => { f.t.open(); f.t.push(hello({ desktop: true })); });
    const links = [title(), guide(`${t("userGuide.section")}: ${t("studio.remote")}`), guide(`${t("userGuide.section")}: ${t("studio.retainedBudget")}`)];
    expect(links).toEqual([userGuide(lang), userGuide(lang, "otherDevice"), userGuide(lang, "retainedData")]);
    for (const link of links) expect(link).toContain(`/blob/v${release}/docs/guides/user-guide.md#`);
  });

  it("writes used and limit as one text", async () => {
    const f = await open();
    act(() => { f.t.open(); f.t.push(hello({})); });
    const row = [...host.querySelectorAll("dl")].find(row => row.querySelector("dt")?.textContent === "Accounted retained data")!;
    expect(row.querySelector("dd")!.textContent).toMatch(/ of 64 MiB$/);
  });
});

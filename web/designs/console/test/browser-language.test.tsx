// @vitest-environment happy-dom
import { effect } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { browserLanguage } from "../../../app/browser-language";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { Preferences, type PrefStore } from "../../../ui-core/src/prefs";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

const JA = "モデルのサービスに接続";
const EN = "Connect a model service";

afterEach(() => vi.unstubAllGlobals());

function browser(saved: string | null = null) {
  const store: PrefStore = { read: () => saved, write: value => { saved = value; } };
  return (locale: string) => load(locale, store);
}

async function load(locale: string, store: PrefStore) {
  vi.stubGlobal("navigator", { language: locale });
  const preferences = new Preferences(store, DESIGNS, browserLanguage());
  const f = await fixtureModel({ route: "setup", lang: preferences.value.value.lang,
    ownerResponds: () => true, capabilities: ["connection.setup", "config.edit"], configure(db) {
      db.threads = {};
      db.details = {};
      const answer = db.answer.bind(db);
      const empty = { present: false, valid: true, content_hash: "", values: {} };
      db.answer = call => call.command === "config.get" ? { ok: true, result: { file: empty, loaded: empty } } : answer(call);
    } });
  const host = document.createElement("div");
  document.body.append(host);
  const sync = effect(() => { f.model.lang.value = preferences.value.value.lang; });
  const hasHeading = (name: string) => [...host.querySelectorAll("h1,h2,h3")].some(heading => heading.textContent === name);
  const button = (name: string) => [...host.querySelectorAll("button")].find(control => control.textContent?.trim() === name);
  const shown = async (visible: () => boolean, action?: () => void) => {
    const publication = domPublication(host, visible);
    try { if (action) act(action); await publication.promise; } finally { publication.dispose(); }
  };
  act(() => render(<App context={{ model: f.model, prefs: preferences.value, designs: DESIGNS,
    updatePrefs: change => preferences.update(change), submitToken: async () => false }} />, host));
  return {
    setup: (heading: string) => shown(() => hasHeading(heading)),
    appearance: () => shown(() => !!button("Light"), () => f.model.applyRoute({ view: "settings", section: "appearance" })),
    press: (name: string) => shown(() => button(name)?.getAttribute("aria-pressed") === "true", () => button(name)!.click()),
    close: () => { render(null, host); host.remove(); sync(); f.model.dispose(); f.data.stop(); },
  };
}

async function visit(open: ReturnType<typeof browser>, locale: string, run: (page: Awaited<ReturnType<typeof load>>) => Promise<void>) {
  const page = await open(locale);
  try { await run(page); } finally { page.close(); }
}

it.each([["ja-JP", JA], ["de-DE", EN]])("uses %s on first start and after a theme change", async (locale, heading) => {
  const open = browser();
  await visit(open, locale, async page => { await page.setup(heading); await page.appearance(); await page.press("Light"); });
  await visit(open, locale, page => page.setup(heading));
  // A later browser-language change exposes an accidental persisted fallback.
  await visit(open, locale === "ja-JP" ? "de-DE" : "ja-JP", page => page.setup(locale === "ja-JP" ? EN : JA));
});

it("keeps English after choosing it in a Japanese browser", async () => {
  const open = browser();
  await visit(open, "ja-JP", async page => { await page.setup(JA); await page.appearance(); await page.press("English"); });
  await visit(open, "ja-JP", page => page.setup(EN));
});

it("respects the language saved by an earlier version", async () => {
  await visit(browser(JSON.stringify({ lang: "ja", theme: "light" })), "de-DE", page => page.setup(JA));
});

it("falls back to the browser when storage cannot be read", async () => {
  await visit(locale => load(locale, { read() { throw Error("storage blocked"); }, write() { throw Error("storage blocked"); } }), "ja", page => page.setup(JA));
});

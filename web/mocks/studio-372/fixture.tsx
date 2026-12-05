import { signal } from "@preact/signals-core";
import { render } from "preact";
import { mount } from "../../designs/console";
import { DESIGNS } from "../../designs/registry";
import { type Prefs } from "../../ui-core/src";
import { fixtureModel } from "../../ui-core/test/fixture";
import { Preview, words } from "./proposal";
import "./proposal.css";

const params = new URLSearchParams(location.search);
const lang = params.get("lang") === "ja" ? "ja" : "en";
const thread = params.get("surface") === "thread";
const after = params.get("variant") === "after";
const phone = matchMedia("(max-width: 620px)").matches;
document.documentElement.lang = lang;
history.replaceState(null, "", thread ? "#/conversation/lead" : "#/settings/agent");
const path = "/home/me/dev/shellboy/AGENTS.md";
const { model } = await fixtureModel({ lang, route: thread ? "conversation" : "settings", section: thread ? undefined : "agent", threadId: thread ? "lead" : undefined,
  capabilities: ["history.window", "thread.settings"], configure(db) {
    db.details.lead = { ...db.details.lead!, agents_path: path };
  },
});
if (thread) model.setPanelTab("settings");
const prefs = signal<Prefs>({ design: "console", theme: "console", lang, weights: { cached: 0.1, output: 5 } });
const app = document.getElementById("app")!;
mount(app, { model, designs: DESIGNS, prefs, setPrefs: change => { prefs.value = { ...prefs.value, ...change }; }, submitToken: async () => false,
  setGuideEnabled: () => {}, readGuideServeLine: async () => ({ instance: "i1", line: "shellboy serve --config ./config.toml" }),
});

const select = (selector: string) => new Promise<HTMLElement>(resolve => {
  const scan = () => {
    const found = app.querySelector<HTMLElement>(selector);
    if (found) { observer.disconnect(); resolve(found); }
  };
  const observer = new MutationObserver(scan);
  observer.observe(app, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  scan();
});
if (thread && phone) {
  const opener = await select("[data-conversation-header] .shell-toggle-panel, .compact-panel-footer .shell-toggle-panel");
  opener.click();
}
const pane = await select(thread
  ? `${phone ? "[data-phone-panel] " : ""}#panel-page-settings:not([hidden]) > .stack`
  : ".subview-main");
if (after) {
  if (!thread) {
    const label = app.querySelector('[href="#/settings/agent"] [data-icon-label]');
    if (label) label.textContent = words[lang].title;
    for (const element of pane.children) element.setAttribute("data-mock-replaced", "");
  } else {
    const old = pane.querySelector<HTMLElement>('[data-setting-id="thread.agents"]');
    old?.setAttribute("data-mock-replaced", "");
  }
  const outlet = document.createElement("div");
  pane.prepend(outlet);
  render(<Preview thread={thread} lang={lang} showPreview={params.get("preview") === "yes"} />, outlet);
}
if (!thread && phone && params.get("menu") === "yes") {
  const button = await select('.subview-nav [data-section-layout="phone"] button[aria-expanded="false"]');
  button.click();
}
document.documentElement.dataset.mockReady = "true";

import { signal } from "@preact/signals-core";
import { render } from "preact";
import { mount } from "../../designs/console";
import { DESIGNS } from "../../designs/registry";
import { type Prefs } from "../../ui-core/src";
import { fixtureModel, settle } from "../../ui-core/test/fixture";
import { LaunchPreview } from "./proposal";
import "./proposal.css";

const opts = new URLSearchParams(location.search);
const after = opts.get("variant") === "after";
const stage = opts.get("stage") ?? "library";
const root = document.getElementById("app")!;
const previewUrl = (stage: string) => `?variant=after&stage=${stage}`;
const { model, t, db } = await fixtureModel({ route: "apps", pathBrowse: true, configure(db) {
  const answer = db.answer.bind(db);
  db.answer = call => {
    if (call.command === "apps.list") return { ok: true, result: { apps: [
      { name: "repo-board", title: "Repository board", thread: "lead", thread_title: "Improve history search", instances: ["studio", "services"] },
      { name: "notes", title: "Notes", thread: "lead", thread_title: "Improve history search" },
    ] } };
    if (call.command === "apps.instance.create") return { ok: true, result: { changed: true, thread: "lead" } };

    if (call.command === "apps.open") {
      const { instance } = call.args as { instance?: string };
      return { ok: true, result: { name: "repo-board", title: "Repository board", url: `/board.html?name=${instance ?? "studio"}`, thread: "lead" } };
    }
    return answer(call);
  };
} });
if (stage === "tabs" || stage === "tabs-services") {
  for (const instance of ["studio", "services", stage === "tabs-services" ? "services" : "studio"]) {
    model.applyRoute({ view: "apps", appName: "repo-board", appInstance: instance });
    await settle(t, db);
  }
}
const activeName = stage === "tabs-services" ? "services" : "studio";
const exampleRoute = (name: string) => `#/apps/repo-board?repo=%2Fwork%2F${name}&view=${name === "studio" ? "overview" : "checks"}`;
history.replaceState(null, "", stage.startsWith("tabs") ? (after ? exampleRoute(activeName) : `#/apps/repo-board/${activeName}`) : "#/apps");
const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
mount(root, { model, designs: DESIGNS, prefs, setPrefs: change => { prefs.value = { ...prefs.value, ...change }; }, submitToken: async () => false });

const waitFor = (selector: string) => new Promise<HTMLElement>(resolve => {
  const scan = () => { const found = root.querySelector<HTMLElement>(selector); if (found) { observer.disconnect(); resolve(found); } };
  const observer = new MutationObserver(scan);
  observer.observe(root, { childList: true, subtree: true });
  scan();
});
const phone = matchMedia("(max-width: 620px)").matches;
if (stage.startsWith("tabs")) {
  const toolbar = await waitFor(".apps-toolbar");
  if (phone) (await waitFor('.apps-host [data-section-layout="phone"] button')).click();
  const nav = await waitFor(phone ? 'dialog .secnav' : '.apps-host .secnav');
  if (after) {
    const summaries = { studio: "studio / Overview", services: "services / Checks" } as const;
    toolbar.querySelector("strong")!.textContent = `Repository board: ${summaries[activeName]}`;
    for (const name of ["studio", "services"] as const) {
      const link = nav.querySelector<HTMLAnchorElement>(`a[href="#/apps/repo-board/${name}"]`)!;
      link.querySelector('[data-icon-label]')!.textContent = `Repository board: ${summaries[name]}`;
      link.href = exampleRoute(name);
      link.addEventListener("click", event => { event.preventDefault(); event.stopImmediatePropagation(); location.href = previewUrl(name === "studio" ? "tabs" : "tabs-services"); });
    }
  }
} else {
  const card = await waitFor('.app-card:has(a[href="#/apps/repo-board"])');
  if (after) {
    root.dataset.mockParams = "true";
    const title = card.querySelector<HTMLAnchorElement>(".app-card-title")!;
    title.href = previewUrl("form");
    const outlet = document.createElement("div");
    card.insertBefore(outlet, card.querySelector(".excerpt"));
    render(<LaunchPreview model={model} show={stage === "form"} openHref={previewUrl("form")} closeHref={previewUrl("library")} onOpen={(repo, view) => {
      location.href = previewUrl(repo.endsWith("services") && view === "checks" ? "tabs-services" : "tabs");
    }} />, outlet);
  } else if (stage === "form") card.querySelector("details")!.open = true;
}
document.documentElement.dataset.mockReady = "true";

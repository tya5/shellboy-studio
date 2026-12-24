// @vitest-environment happy-dom
// Studio 559: the shell owns one main landmark and one page heading for every route, and
// sidebar bands and Thread rows are named by their visible text first.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { render } from "../../../test/mounted-render";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { fixtureModel } from "../../../ui-core/test/fixture";
import type { DesignContext, Prefs } from "../../../ui-core/src";
import type { ViewName } from "../../../ui-core/src/route";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";
import { ThreadGroup } from "../system/components/ThreadGroup";
import { ThreadItem } from "../system/components/ThreadItem";
import { countFact } from "../system/components/StableValue";
import { accessibleDescription, visibleText } from "./fixtures/accessible-name";

let host: HTMLElement | undefined;
afterEach(() => { if (host) { render(null, host); host.remove(); host = undefined; } });
const mount = (children: preact.ComponentChildren) => {
  host = document.body.appendChild(document.createElement("div"));
  act(() => render(children, host!));
  return host;
};
const named = (element: Element) => (element.getAttribute("aria-labelledby") ?? "").split(/\s+/)
  .map(id => host!.querySelector(`[id="${id}"]`)?.textContent ?? "").join(" ");

it.each<ViewName>(["conversation", "inbox", "analytics", "settings", "branches", "apps"])("renders one main and one visible page heading on %s", async route => {
  const { model, data } = await fixtureModel({ route, threadId: route === "conversation" ? "lead" : undefined, lang: "en" });
  try {
    const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
    const context: DesignContext = { model, designs: DESIGNS, prefs, updatePrefs: change => { prefs.value = { ...prefs.value, ...change(prefs.value) }; }, submitToken: async () => true };
    const el = mount(<App context={context} />);
    const main = el.querySelectorAll("main");
    expect(main).toHaveLength(1);
    expect(main[0]!.querySelector(".view")).not.toBeNull();
    const headings = el.querySelectorAll("h1");
    expect(headings).toHaveLength(1);
    const heading = headings[0]!;
    expect(main[0]!.contains(heading)).toBe(true);
    expect(heading.closest("[hidden],[aria-hidden='true'],.view")).toBeNull();
    expect(heading.textContent).toBe(route === "conversation" ? model.selectedRow.value?.summary.title : model.t.value(`view.${route}`));
  } finally { model.dispose(); data.stop(); }
});

it("names a band by its visible text and describes its action and partial coverage", () => {
  const el = mount(<ThreadGroup label="All" count={countFact(4, false)} countCaption={n => `Threads: ${n}`} lowerBoundLabel={value => `${value} or more`} countPartial="Partial Active coverage"
    fold={{ open: true, show: "Expand", hide: "Collapse", onToggle: () => {} }} />);
  const band = el.querySelector<HTMLButtonElement>(".tgroup-toggle")!;
  expect(visibleText(band)).toBe("AllThreads: 4+ !");
  expect(band.getAttribute("aria-label")).toBe("All, Threads: 4 or more");
  expect(band.getAttribute("aria-expanded")).toBe("true");
  expect(accessibleDescription(band)).toBe("Collapse, Partial Active coverage");
});

it("names a Thread row by its title, badge and age in visual order and describes status and questions", () => {
  const el = mount(<div role="tree"><ThreadItem sidebar href="#/conversation/lead" linkId="row" title="Release prep" status="running" statusLabel="Running" depth={0} current={false}
    treePosition={{ setsize: 1, posinset: 1 }} pending={countFact(17, false)} lang="en" age={<>2h</>} /></div>);
  const item = el.querySelector('[role="treeitem"]')!;
  const link = item.querySelector("a")!;
  expect(link.hasAttribute("aria-label")).toBe(false);
  expect(named(item)).toBe("Release prep 9+ 2h");
  expect(visibleText(item).replace(/\s+/g, "")).toBe("Releaseprep9+2h");
  expect(accessibleDescription(item)).toBe("Running, Questions: 17+");
});

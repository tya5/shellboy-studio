import { SectionLayoutContext } from "../system/components/SectionNav";
// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { fixtureModel, settle, usageItem, usagePage } from "../../../ui-core/test/fixture";
import type { DesignContext, Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { Analytics } from "../screens/Analytics";

async function mounted(incomplete = false, largeCount = false, title?: string) {
  const f = await fixtureModel({ route: "analytics", section: "threads", configure(db) {
    if (title !== undefined) db.threads.lead = { ...db.threads.lead!, title };
    const fallback = db.answer.bind(db);
    db.answer = call => {
      const args = call.args as { group_by?: string; cursor?: string };
      if (call.command !== "usage.get" || args.group_by !== "thread") return fallback(call);
      if (args.cursor) return { ok: true, result: { ...usagePage([
        usageItem("child", { input: 160, cached: 150, output: 10 }),
      ]), excluded_time_count: incomplete ? 1 : 0 } };
      return { ok: true, result: usagePage([
        usageItem("lead", { input: largeCount ? 10_000_120 : 120, cached: 20, output: 20, compactions: 1, summary: [30, 10, 10] }),
      ], "next") };
    };
  } });
  const host = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs() {}, submitToken: async () => true };
  act(() => render(<SectionLayoutContext.Provider value={{ ...context, t: context.model.t.value, narrow: false }}><Analytics context={context} /></SectionLayoutContext.Provider>, host));
  return { ...f, host, done() { act(() => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); } };
}

it("ranks by the selected metric and scales only its decorative segments", async () => {
  const f = await mounted();
  try {
    const rows = () => [...f.host.querySelectorAll("table[data-compact] tbody tr")];
    const width = (row: Element) => [...row.querySelectorAll<HTMLElement>("[aria-hidden] [data-series]")].reduce((n, s) => n + parseFloat(s.style.flexBasis), 0);
    expect(rows().map(row => row.querySelector("button")?.getAttribute("aria-label"))).toEqual(["Improve history search", "Review query path"].map(title => f.model.t.value("ranking.open", { title })));
    expect(rows()[0]!.textContent).toContain("160");
    expect(width(rows()[0]!)).toBe(100);
    expect(width(rows()[1]!)).toBe(12.5);
    act(() => [...f.host.querySelectorAll("button")].find(b => b.textContent === "Cached input")!.click());
    expect(rows().map(row => row.querySelector("button")?.getAttribute("aria-label"))).toEqual(["Review query path", "Improve history search"].map(title => f.model.t.value("ranking.open", { title })));
    expect(width(rows()[1]!)).toBeCloseTo(100 * 20 / 150);
    expect(rows()[1]!.querySelectorAll("[aria-hidden] [data-series]")).toHaveLength(1);
    expect(rows()[1]!.querySelector("[aria-hidden] [data-series]")?.getAttribute("data-series")).toBe("1");
    expect(f.t.calls("usage.get")).toHaveLength(2);
  } finally { f.done(); }
});

it("withholds rank and share when the completed cursor walk excluded records", async () => {
  const f = await mounted(true);
  try {
    expect(f.host.querySelector("section[data-section-state=failed] [data-section-slot=status]")?.textContent).toBe(f.model.t.value("section.readFailed"));
    expect(f.host.querySelector("table[data-compact]")).toBeNull();
  } finally { f.done(); }
});

it("opens the same-period model view and restores the row on Back", async () => {
  const f = await mounted();
  try {
    act(() => f.host.querySelector<HTMLButtonElement>("table[data-compact] tbody button")!.click());
    await act(async () => { await settle(f.t, f.db); });
    const back = [...f.host.querySelectorAll("button")].find(b => b.textContent === "Back to ranking")!;
    expect(document.activeElement).toBe(back);
    expect(f.t.calls("usage.get").at(-1)?.args).toMatchObject({ group_by: "model", thread_id: "lead", since: f.model.insights.period.value.since, until: f.model.insights.period.value.until });
    act(() => back.click());
    expect(document.activeElement?.getAttribute("aria-label")).toBe(f.model.t.value("ranking.open", { title: "Improve history search" }));
  } finally { f.done(); }
});

it("shows the Thread and compact token amount with its exact value in the phone ranking", async () => {
  const title = "Improve history search and verify the ranking across all retained Threads";
  const f = await mounted(false, true, title);
  try {
    expect(f.host.textContent).toContain(title);
    expect(f.host.querySelector('[title="10,000,160"]')?.textContent).toBe("10M");
    expect([...f.host.querySelectorAll<HTMLButtonElement>("button")].some(button =>
      button.getAttribute("aria-label") === `Open breakdown for ${title}`)).toBe(true);
  } finally { f.done(); }
});

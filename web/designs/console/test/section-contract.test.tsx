import { countFact } from "../system/components/StableValue";

// @vitest-environment happy-dom
import { fixtureModel } from "../../../ui-core/test/fixture";
import { idleScheduler } from "../../../test-support/manual-scheduler";
import { GuideSourcesView } from "../screens/GuideRegistrationContent";
import { initGuideSources } from "../screens/guide-registration-state";
import { Setup } from "../screens/Setup";
import { signal } from "@preact/signals";
import { act } from "preact/test-utils";
import { SectionLanguage } from "../system/section/language";
import { render } from "preact";
import { expect, it, vi } from "vitest";
import { activityStatusLabel } from "../../../ui-core/src";
import { translator } from "../../../ui-core/src/i18n";
import { SectionPages } from "../system/section/navigation";
import { Section } from "../system/section/Section";
import { ConnectionStatus, running } from "../system/connection-status";
import { expectSectionAnatomy } from "./fixtures/section-invariant";
import type { ListRowSpec, SectionState } from "../system/section/spec";
import { accessibleDescription, buttonAccessibleName } from "./fixtures/accessible-name";

const t = translator("en");

it("keeps typed slots and their controls within a single named Section", () => {
  const host = document.createElement("div");
  const open = vi.fn(), change = vi.fn(), more = vi.fn();
  const row: ListRowSpec = { family: "list", id: "one", title: "Command", mark: { kind: "icon", icon: "work.command" },
    target: { kind: "open", open }, control: { kind: "switch", label: "Enable command", on: true, change },
    line2: { left: { kind: "path", path: "/home/owner/project", home: "/home/owner" }, right: { kind: "duration", ms: 2000 } } };
  const count = countFact(1, false);
  try {
    render(<Section t={t} subject="context-commands"
      spec={{ title: "Commands", rows: [row], state: "ready", count, more: { hidden: "unknown", open: more } }} />, host);
    const section = host.querySelector('section[aria-label="Commands"]')!;
    expectSectionAnatomy(host, 1);
    expect(section.querySelector('[data-section-slot="line2"]')?.firstElementChild?.textContent).toBe('~/project');
    section.querySelector<HTMLButtonElement>('[data-row-control] button')?.click();
    expect(change).toHaveBeenCalledWith(false);
    expect(open).not.toHaveBeenCalled();
    const continuation = Array.from(section.querySelectorAll('button')).find(button => button.textContent === t("section.showMore"));
    expect(section.querySelector('[data-section-slot="show-all"]')).toBeNull();
    continuation?.click();
    expect(more).toHaveBeenCalledOnce();
  } finally { render(null, host); }
});

it("renders a localized wall-clock fact as a semantic time", () => {
  const host = document.createElement("div");
  const iso = "2026-12-14T18:10:00Z";
  const row: ListRowSpec = { family: "list", id: "sent", title: "Question", mark: { kind: "icon", icon: "panel.reply_needed" }, target: { kind: "none" },
    line2: { left: { kind: "party", name: "Recipient", relation: "recipient" }, right: { kind: "clock-time", iso } } };
  try {
    render(<Section t={t} language="en" subject="asked_by" spec={{ title: "Requests sent", rows: [row], state: "ready" }} />, host);
    const time = host.querySelector("time");
    expect(time?.getAttribute("datetime")).toBe(iso);
    expect(time?.textContent).toBe(new Date(iso).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" }));
  } finally { render(null, host); }
});

it.each([
  ["empty", t("panel.emptyList")], ["loading", t("common.loading")],
  ["failed", t("section.readFailed")], ["stale", t("activity.refreshFailed")],
] as const)("renders only the Section-owned %s copy", (state: SectionState, text) => {
  const host = document.createElement("div");
  try {
    render(<Section t={t} subject="context-commands"
      spec={{ title: "Commands", rows: [], state }} />, host);
    expectSectionAnatomy(host, 1);
    expect(host.querySelector('[data-section-slot="empty"], [data-section-slot="status"]')?.textContent).toBe(text);
    expect(host.querySelector("button")).toBeNull();
  } finally { render(null, host); }
});


it.each([
  '<section aria-label="Legacy"></section>',
  '<div>unowned body content</div>',
  'unowned body text',
])("rejects non-contract markup alongside a typed Section: %s", markup => {
  const host = document.createElement("div");
  try {
    render(<Section t={t} subject="context-commands" spec={{ title: "Commands", rows: [], state: "empty" }} />, host);
    const destination = markup.startsWith("<section") ? host : host.querySelector("[data-section-body]")!;
    destination.insertAdjacentHTML("beforeend", markup);
    expect(() => expectSectionAnatomy(host, 1)).toThrow();
  } finally { render(null, host); }
});


it.each([
  [undefined, "cd /home/dev/src; cat /home/developer/keep"],
  ["home/dev", "cd /home/dev/src; cat /home/developer/keep"],
  ["/home/dev/", "cd ~/src; cat /home/developer/keep"],
])("uses a qualified home only for display and gives overflow its own lane (%s)", (qualifiedHome, shown) => {
  const host = document.createElement("div");
  const open = vi.fn();
  const ja = translator("ja");
  const command = "cd /home/dev/src; cat /home/developer/keep";
  try {
    render(<Section t={ja} subject="work" spec={{ title: "Work", state: "ready", rows: [{ family: "list", id: "shell", title: "Build",
      mark: { kind: "execution", icon: "work.terminal", status: "running", command, qualifiedHome },
      menu: { label: "Execution actions", items: [{ id: "stop", label: "Stop", icon: "action.stop", run: () => {} }] },
      target: { kind: "open", open },
    }] }} />, host);
    expectSectionAnatomy(host, 1);
    const trigger = host.querySelector<HTMLButtonElement>("[data-panel-row-trigger]")!;
    expect(trigger.querySelector("[data-status=running]")?.getAttribute("aria-label")).toBe(activityStatusLabel(ja, "running"));
    expect(trigger.querySelector("[data-status=running]")?.textContent).toBe("");
    expect(trigger.querySelector(".panel-list-chevron")).toBeNull();
    expect(host.querySelector('[data-row-action] button[aria-label="Execution actions"]')).not.toBeNull();
    expect(trigger.querySelector("code")?.textContent).toBe(shown);
    trigger.click();
    expect(open).toHaveBeenCalledOnce();
  } finally { render(null, host); }
});

it("takes Section language from the model signal, not the formatter fallback", () => {
  const host = document.createElement("div");
  const lang = signal("ja");
  const section = <Section t={t} subject="work" language="en" spec={{ title: "Work", rows: [], state: "empty" }} />;
  try {
    act(() => render(section, host));
    expect(host.querySelector("section")?.getAttribute("lang")).toBeNull();
    act(() => render(<SectionLanguage.Provider value={lang}>{section}</SectionLanguage.Provider>, host));
    expect(host.querySelector("section")?.getAttribute("lang")).toBe("ja");
    act(() => { lang.value = "en"; });
    expect(host.querySelector("section")?.getAttribute("lang")).toBe("en");
  } finally { render(null, host); }
});

const continuationRow: ListRowSpec = { family: "list", id: "visible", title: "Visible item", mark: { kind: "icon", icon: "artifact.unknown" }, target: { kind: "none" } };

it("does not use a lower bound to create a numbered drill-in; an exact amount still opens the same list", () => {
  const host = document.createElement("div");
  const draw = (exact: boolean) => act(() => render(<SectionPages tabLabel="Outputs"><Section t={t} subject="outputs"
    spec={{ title: "Outputs", state: "ready", rows: [continuationRow], count: countFact(12_346, exact) }} /></SectionPages>, host));
  try {
    draw(false);
    expect(host.querySelector('[data-section-slot="show-all"]')).toBeNull();
    draw(true);
    const button = host.querySelector<HTMLButtonElement>('[data-section-slot="show-all"]')!;
    expect(button.textContent).toBe("Show 12.3K more");
    expect(button.querySelector('[title="12,345"]')?.getAttribute("aria-label")).toBe("12,345");
    act(() => button.click());
    expect(host.querySelector('[data-panel-back]')?.getAttribute("aria-label")).toBe(t("panel.backToTab", { tab: "Outputs" }));
    expect(host.textContent).toContain(continuationRow.title);
  } finally { render(null, host); }
});

it("describes named settings actions with their own blocker and refuses activation", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const change = vi.fn(), inherit = vi.fn(), undo = vi.fn();
  const reason = t("activity.actionPending");
  try {
    act(() => render(<Section t={t} subject="connection-settings" spec={{
      title: "Connection settings", state: "ready", rows: [{ family: "property", id: "flag", label: "Connection option",
        value: { kind: "scope", name: "Inherited" },
        editor: { kind: "config-boolean", control: { state: running(reason) }, change, inherit },
        feedback: { kind: "status", message: t("config.applyNow"), undo: { control: { state: running(reason) }, run: undo } },
      }],
    }} />, host));
    const named = (label: string) => [...host.querySelectorAll("button")].find(button => buttonAccessibleName(button) === label)!;
    const description = (button: HTMLElement) => (button.getAttribute("aria-describedby") ?? "").split(/\s+/)
      .map(id => document.getElementById(id)?.textContent).filter(Boolean).join(" ");
    for (const label of [t("config.on"), t("config.undo")]) {
      const button = named(label);
      expect(description(button)).toBe(reason);
      button.click();
    }
    const inherited = named(t("config.inherit"));
    expect(description(inherited)).toBe(`${t("config.alreadyInherited")} ${reason}`);
    inherited.click();
    expect(change).not.toHaveBeenCalled();
    expect(inherit).not.toHaveBeenCalled();
    expect(undo).not.toHaveBeenCalled();
  } finally {
    act(() => render(null, host));
    host.remove();
  }
});

it("ends every heading count in one trailing lane before the reserved action lane (#551)", () => {
  const host = document.createElement("div");
  render(<><Section t={t} language="en" subject="a" spec={{ title: "No count", state: "empty", rows: [] }} />
    <Section t={t} language="en" subject="b" spec={{ title: "Counted", state: "empty", rows: [], count: countFact(0) }} /></>, host);
  expectSectionAnatomy(host, 2);
  for (const heading of host.querySelectorAll('[data-section-slot="heading"]')) {
    expect(heading.lastElementChild?.matches('[data-section-slot="action-lane"]')).toBe(true);
    expect(heading.querySelector("h3")?.lastElementChild?.matches('[data-stable-value="count"]')).toBe(true);
  }
  render(null, host);
});

// Studio #580: a Metric label never wraps because of its value's note. The note is its own row-wide
// line under the value, so the value column holds only the value; the label column keeps the rest.
it("puts a Metric value's note on its own row-wide line so the label never narrows for it", () => {
  const host = document.createElement("div");
  const values = [
    { family: "metric" as const, id: "cache", label: "Cache rate", value: { kind: "ratio" as const, fraction: 0.7, excluded: 3 } },
    { family: "metric" as const, id: "cache-none", label: "Cache rate", value: { kind: "ratio" as const, excluded: 1 } },
    { family: "metric" as const, id: "plain", label: "Cache rate", value: { kind: "ratio" as const, fraction: 0.2 } },
  ];
  try {
    render(<Section t={t} subject="thread-usage" spec={{ title: "Usage", rows: values, state: "ready" }} />, host);
    const rows = [...host.querySelectorAll<HTMLElement>('[data-row-family="metric"]')];
    expect(rows.map(row => [...row.children].map(child => `${child.tagName.toLowerCase()}${child.classList.contains("section-value-note") ? ".note" : ""}:${child.textContent}`))).toEqual([
      ["dt:Cache rate", "dd:70%", `dd.note:${t("usage.excluded", { n: 3 })}`],
      ["dt:Cache rate", `dd:${t("analytics.noValue")}`, `dd.note:${t("usage.excludedOne")}`],
      ["dt:Cache rate", "dd:20%"],
    ]);
    // The value cell never holds a note (design-system.test.ts checks the note's row-wide line).
    expect(host.querySelector('[data-row-family="metric"] > dd:not(.section-value-note) .section-value-note')).toBeNull();
  } finally { render(null, host); }
});

it("keeps the focused paging control through refusal and reread, then focuses the accepted row", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const row = (id: string): ListRowSpec => ({ family: "list", id, title: id, target: { kind: "link", href: `#${id}` } });
  let finish!: (ids?: readonly string[]) => void;
  const open = vi.fn(() => new Promise<readonly string[] | undefined>(resolve => { finish = resolve; }));
  const show = (phase: "more" | "refused" | "retrying" | "accepted", ownFailure = false) => render(<Section t={t} subject="direct-children" spec={{
    title: "Children", state: ownFailure ? "stale" : "ready", retry: ownFailure ? { run: vi.fn() } : undefined,
    rows: phase === "accepted" ? [row("kept"), row("new")] : [row("kept")],
    more: phase === "accepted" ? undefined : { hidden: "unknown", retry: phase !== "more" && !ownFailure, pending: phase === "retrying", open },
  }} />, host);
  try {
    act(() => show("more"));
    const more = host.querySelector<HTMLButtonElement>('[data-section-slot="continuation"]')!;
    act(() => { more.focus(); more.click(); });
    await act(async () => { show("refused"); finish(); });
    expect(document.activeElement).toBe(more);
    expect(more.closest('[role="alert"]')?.previousElementSibling?.textContent).toBe("kept");
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
    act(() => show("refused", true));
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(more.textContent).toBe(t("section.showMore"));
    expect(host.querySelector('[data-section-slot="retry"]')).not.toBe(more);
    act(() => { more.click(); show("retrying"); });
    expect(more.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(more);
    await act(async () => { show("accepted", true); finish(["new"]); });
    expect(document.activeElement).toBe(host.querySelector('a[href="#new"]'));
  } finally { act(() => render(null, host)); host.remove(); }
});

it("blocks an action row in place like a Button and never a row that only opens a page (Studio #671)", () => {
  const host = document.createElement("div");
  const open = vi.fn();
  const action = (block?: { kind: "connection" } | { kind: "running"; words: string }): ListRowSpec => ({ family: "list", id: "trim", title: "Trim", navigation: true, target: { kind: "open", open }, block });
  const paint = (row: ListRowSpec) => render(<ConnectionStatus.Provider value="connection-status"><Section t={t} subject="actions" labelOnly spec={{ title: "Actions", state: "ready", rows: [row] }} /></ConnectionStatus.Provider>, host);
  try {
    paint(action({ kind: "connection" }));
    const row = host.querySelector<HTMLButtonElement>("[data-panel-row-navigation] > button")!;
    expect([row.disabled, row.getAttribute("aria-disabled"), row.getAttribute("aria-describedby")]).toEqual([false, "true", "connection-status"]);
    expect(row.querySelector(".panel-list-chevron")).not.toBeNull();
    row.click();
    paint(action({ kind: "running", words: "Deleting" }));
    expect(host.querySelector("[data-panel-row-navigation] > button")).toBe(row);
    expect([row.getAttribute("aria-busy"), host.querySelector(`#${CSS.escape(row.getAttribute("aria-describedby")!)}`)?.textContent]).toEqual(["true", "Deleting"]);
    row.click();
    expect(open).not.toHaveBeenCalled();
    paint(action());
    expect([row.getAttribute("aria-disabled"), row.getAttribute("aria-describedby")]).toEqual([null, null]);
    row.click();
    expect(open).toHaveBeenCalledOnce();
  } finally { render(null, host); }
});

it("draws a Storage row's measured words, count phrase and clock in the size lane, its check apart from its target (Studio #671)", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const toggle = vi.fn(), open = vi.fn();
  const row = (id: string, storageValue: Extract<ListRowSpec, { storageValue: object }>["storageValue"], extra: Partial<ListRowSpec> = {}) => ({ family: "list", id, title: id, target: { kind: "none" }, storageValue, ...extra }) as ListRowSpec;
  try {
    render(<Section t={t} subject="sizes" spec={{ title: "Sizes", state: "ready", completeFacts: true, rows: [
      row("measuring", { kind: "measure-state", state: "measuring" }, { check: { label: "measuring", checked: false, toggle }, target: { kind: "open", open } }),
      row("count", { kind: "count-phrase", pattern: t("largeThreads.measuredCount"), facts: { measured: countFact(1, true), count: countFact(3, true) } }),
      row("clock", { kind: "clock-time", iso: "2026-12-25T01:20:00Z", localDate: "2026-12-26" }),
    ] }} />, host);
    const value = (id: string) => host.querySelector(`[data-panel-row-id="${id}"] [data-storage-size]`)?.textContent;
    expect([value("measuring"), value("count"), host.querySelector('[data-panel-row-id="clock"] time')?.getAttribute("datetime")])
      .toEqual([t("largeThreads.rowMeasuring"), "1 / 3", "2026-12-25T01:20:00Z"]);
    host.querySelector<HTMLInputElement>('[data-panel-row-id="measuring"] input[type=checkbox]')!.click();
    expect([toggle.mock.calls.length, open.mock.calls.length]).toEqual([1, 0]);
    host.querySelector<HTMLButtonElement>('[data-panel-row-id="measuring"] [data-panel-row-trigger]')!.click();
    expect([toggle.mock.calls.length, open.mock.calls.length]).toEqual([1, 1]);
  } finally { render(null, host); host.remove(); }
});

it("keeps each card action in its place, naming its own reason without a line in the card (Studio #671)", () => {
  const host = document.createElement("div");
  const run = vi.fn();
  const paint = (words?: string) => render(<Section t={t} subject="measure" spec={{ title: "Measure", state: "ready", completeFacts: true, rows: [],
    actions: { items: [{ label: "Measure all", run, block: words ? { kind: "reason", words } : undefined }, { label: "Measure selected", run, block: { kind: "unavailable" } }] } }} />, host);
  try {
    paint();
    const [all, selected] = [...host.querySelectorAll<HTMLButtonElement>('[data-section-slot="actions"] button')];
    expect([all!.getAttribute("aria-disabled"), selected!.disabled, accessibleDescription(all!)]).toEqual([null, true, ""]);
    paint("This list may be out of date.");
    expect([...host.querySelectorAll('[data-section-slot="actions"] button')]).toEqual([all, selected]);
    expect([all!.getAttribute("aria-disabled"), accessibleDescription(all!), all!.nextElementSibling?.getAttribute("role")]).toEqual(["true", "This list may be out of date.", "tooltip"]);
    expect([...host.querySelector('[data-section-slot="actions"]')!.children].map(el => el.className)).toEqual(["action-row"]);
    all!.click();
    expect(run).not.toHaveBeenCalled();
  } finally { render(null, host); }
});


it("reserves a list-wide track before the title-line value arrives (#681)", () => {
  const host = document.createElement("div");
  const row = { family: "list", id: "one", title: "First row", mark: { kind: "icon", icon: "work.command" },
    target: { kind: "open", open() {} }, value: { kind: "instruction-state", state: "applied" } } as const satisfies ListRowSpec;
  const draw = (rows: readonly ListRowSpec[]) => render(<Section t={t} subject="instructions" spec={{ title: "Instructions", state: "ready", rows }} />, host);
  try {
    const secondary = { ...row, valuePlacement: "secondary" } as const;
    draw([{ ...secondary, value: undefined }]);
    expect(host.querySelector("[data-section-body][data-disclosure-only]")).not.toBeNull();
    draw([secondary]);
    expect(host.querySelector("[data-section-body][data-disclosure-only]")).not.toBeNull();
    expect(host.querySelector(".panel-list-chevron")).not.toBeNull();
    draw([secondary, { ...row, id: "two", value: undefined }]);
    expect(host.querySelector("[data-section-body][data-disclosure-only]")).toBeNull();
    expect(host.querySelector(".panel-list-value")).toBeNull();
    draw([secondary, { ...row, id: "two" }]);
    expect(host.querySelector("[data-section-body][data-disclosure-only]")).toBeNull();
    expect(host.querySelector(".panel-list-value")).not.toBeNull();
  } finally { render(null, host); }
});


it.each(["en", "ja"] as const)("includes the rendered heading caption in the action's accessible name (%s)", async lang => {
  const local = translator(lang);
  const { model, data } = await fixtureModel({ route: "setup", lang, capabilities: ["connection.setup"] });
  const host = document.createElement("div");
  const context = { model, scheduler: idleScheduler, designs: [], prefs: signal({ design: "console", theme: "light", lang, weights: { cached: 0.1, output: 5 } }), updatePrefs() {}, submitToken: async () => false };
  const checkHeadingAction = (regionName: string, caption: string) => {
    const region = [...host.querySelectorAll("section[aria-label]")].find(node => node.getAttribute("aria-label") === regionName)!;
    const action = [...region.querySelectorAll("button")].find(node => node.textContent?.trim() === caption)!;
    expect(action).toBeDefined();
    expect(buttonAccessibleName(action)).toContain(action.textContent!.trim());
    expect(buttonAccessibleName(action)).not.toBe(action.textContent!.trim());
  };
  try {
    model.setup.beginAdd();
    model.setup.choose("openai");
    act(() => render(<><GuideSourcesView view={{ t: local, state: initGuideSources(), rows: [], confirmed: true,
      canBrowse: false, disconnected: false, loading: false }} returnFocus={() => null} onIntent={() => {}} /><Setup context={context} /></>, host));
    checkHeadingAction(local("guide.sources"), local("guide.addSource.short"));
    checkHeadingAction(local("setup.url.fixed"), local("setup.edit.short"));
  } finally { render(null, host); model.dispose(); data.stop(); }
});

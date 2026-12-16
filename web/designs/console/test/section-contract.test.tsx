import { countFact } from "../system/components/StableValue";

// @vitest-environment happy-dom
import { signal } from "@preact/signals";
import { act } from "preact/test-utils";
import { SectionLanguage } from "../system/section/language";
import { render } from "preact";
import { expect, it, vi } from "vitest";
import { activityStatusLabel } from "../../../ui-core/src";
import { translator } from "../../../ui-core/src/i18n";
import { SectionPages } from "../system/section/navigation";
import { Section } from "../system/section/Section";
import { expectSectionAnatomy } from "./fixtures/section-invariant";
import type { ListRowSpec, SectionState } from "../system/section/spec";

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
  const draw = (exact: boolean) => act(() => render(<SectionPages><Section t={t} subject="outputs"
    spec={{ title: "Outputs", state: "ready", rows: [continuationRow], count: countFact(12_346, exact) }} /></SectionPages>, host));
  try {
    draw(false);
    expect(host.querySelector('[data-section-slot="show-all"]')).toBeNull();
    draw(true);
    const button = host.querySelector<HTMLButtonElement>('[data-section-slot="show-all"]')!;
    expect(button.textContent).toBe("Show 12.3K more");
    expect(button.querySelector('[title="12,345"]')?.getAttribute("aria-label")).toBe("12,345");
    act(() => button.click());
    expect(host.querySelector('[data-section-slot="back"]')?.textContent).toBe(t("panel.listBack"));
    expect(host.textContent).toContain(continuationRow.title);
  } finally { render(null, host); }
});

it("keeps paging and heading controls in one shared wait notice", () => {
  const host = document.createElement("div");
  const open = vi.fn(), add = vi.fn();
  const show = (blocked: boolean) => act(() => render(<Section t={t} subject="instructions" spec={{
    title: "Instructions", state: "ready", rows: [],
    more: { hidden: "unknown", pending: blocked, open },
    headingAction: { kind: "action", label: "Add instruction", disabled: blocked, disabledReason: t("common.loadingRows"), run: add },
  }} />, host));
  try {
    show(false);
    expect(host.querySelector(".notice")).toBeNull();
    expect(host.querySelector('[data-section-slot="status"]')?.textContent).toBe("");
    show(true);
    const notices = host.querySelectorAll<HTMLElement>(".notice.wait");
    expect(notices).toHaveLength(1);
    expect(notices[0]?.textContent).toBe("Loading");
    expect(host.querySelector('[data-section-slot="status"][role="status"]')?.textContent).toBe("Reading");
    const controls = [...host.querySelectorAll<HTMLButtonElement>('button[aria-disabled="true"]')];
    expect(controls.map(button => button.textContent)).toEqual(["Add instruction", "Show more"]);
    for (const button of controls) {
      expect(button.disabled).toBe(false);
      expect(button.getAttribute("aria-describedby")).toBe(notices[0]?.parentElement?.id);
      button.click();
    }
    expect(open).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
    expect(host.querySelector('[data-section-slot="continuation"]')?.getAttribute("aria-busy")).toBe("true");
    show(false);
    expect(host.querySelector(".notice")).toBeNull();
    expect(host.querySelector('[data-section-slot="status"]')?.textContent).toBe("");
  } finally {
    act(() => render(null, host));
  }
});

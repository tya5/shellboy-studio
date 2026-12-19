import { expect } from "vitest";

/** #551: title | count lane (the h3's trailing child) | always-reserved action lane, so every heading count ends at one x. */
function expectHeadingLanes(heading: HTMLElement) {
  const lanes = [...heading.children];
  expect(lanes.map(lane => lane.matches(".section-title") ? "title" : lane.matches('[data-section-slot="action-lane"]') ? "action" : lane.tagName)).toEqual(["title", "action"]);
  const h3 = lanes[0]!.children;
  expect(h3).toHaveLength(1);
  const parts = [...h3[0]!.children];
  expect(parts).toHaveLength(2);
  expect(parts[0]!.matches("span:not([data-stable-value])")).toBe(true);
  expect(parts[1]!.matches('span.sect-count[data-stable-value="count"]')).toBe(true);
  expect(heading.querySelectorAll('[data-stable-value="count"]')).toHaveLength(1);
  expect(lanes[1]!.children.length).toBeLessThanOrEqual(1);
}

/** Assert structural rules without assuming a title, row count or row family. */
export function expectSectionAnatomy(scope: ParentNode, minimum: number) {
  const sections = [...scope.querySelectorAll<HTMLElement>("section, [data-section], [data-section-state]")];
  expect(sections.length).toBeGreaterThanOrEqual(minimum);
  for (const section of sections) {
    expect(section.matches("section[data-section][data-section-state]")).toBe(true);
    for (const child of section.childNodes) {
      if (child.nodeType === 3 && !child.textContent?.trim()) continue;
      expect(child instanceof Element && child.matches('[data-section-body], [data-section-slot="heading"], button[data-section-slot="back"], [data-section-slot="blocked-notice"]')).toBe(true);
    }
    expect(section.getAttribute("aria-label")).toBeTruthy();
    expect(section.querySelectorAll(':scope > [data-section-slot="heading"] :is(h2,h3)')).toHaveLength(1);
    expectHeadingLanes(section.querySelector<HTMLElement>(':scope > [data-section-slot="heading"]')!);
    expect(section.querySelector("section")).toBeNull();
    expect(section.parentElement?.closest("section[data-section]")).toBeNull();
    const bodies = section.querySelectorAll(":scope > [data-section-body]");
    expect(bodies).toHaveLength(1);
    const body = bodies[0]!;
    for (const child of body.childNodes) {
      if (child.nodeType === 3 && !child.textContent?.trim()) continue;
      expect(child instanceof Element && child.matches('[data-row-family], [data-embedded-view], p[data-section-slot="status"], p[data-section-slot="empty"], [data-section-slot="feedback"], [data-section-slot="continuation-lane"], button[data-section-slot="show-all"]')).toBe(true);
    }
    const rows = [...body.querySelectorAll(":scope > [data-row-family]")];
    expect(body.querySelectorAll("[data-row-family]")).toHaveLength(rows.length);
    const families = new Set(rows.map(row => row.getAttribute("data-row-family")));
    for (const family of families) expect(["list", "property", "metric"]).toContain(family);
    expect(families.size).toBeLessThanOrEqual(1);
    const embedded = body.querySelectorAll(":scope > [data-embedded-view]");
    expect(embedded.length).toBeLessThanOrEqual(1);
    expect(body.querySelectorAll("[data-embedded-view]")).toHaveLength(embedded.length);
    if (embedded.length) expect(rows).toHaveLength(0);
    for (const row of rows) {
      for (const slot of ["line2", "value", "placement"]) {
        expect(row.querySelectorAll(`[data-section-slot="${slot}"]`).length).toBeLessThanOrEqual(1);
      }
      expect(row.querySelectorAll("[data-row-control]").length).toBeLessThanOrEqual(1);
    }
    for (const slot of ["continuation", "show-all", "back", "empty", "status", "blocked-notice"]) {
      expect(section.querySelectorAll(`[data-section-slot="${slot}"]`).length).toBeLessThanOrEqual(1);
    }
    const actions = section.querySelectorAll('[data-section-slot="continuation"], [data-section-slot="show-all"]');
    expect(actions.length).toBeLessThanOrEqual(1);
    for (const action of actions) expect(action.matches("button")).toBe(true);
    for (const control of body.querySelectorAll("[data-row-control]")) {
      expect(control.closest("[data-row-family=list]")).not.toBeNull();
      const button = control.querySelector("button");
      expect(button?.getAttribute("aria-label")).toBeTruthy();
      expect(button?.textContent?.trim()).toBe("");
    }
    if (!["ready", "stale"].includes(section.dataset.sectionState ?? "")) {
      expect(rows).toHaveLength(0);
      expect(embedded).toHaveLength(0);
    }
  }
}

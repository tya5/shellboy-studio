import { countFact } from "../system/components/StableValue";
// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { render } from "preact";
import { expect, it } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { Section } from "../system/section/Section";
import { SectionPages } from "../system/section/navigation";
import type { ListRowSpec } from "../system/section/spec";

import { ArtifactListView } from "../screens/ArtifactPanel";
import { AttachmentListView, ContextCommandsView } from "../screens/Conversation";
import { DefinitionListView } from "../screens/SchedulePanel";

const t = translator("ja");
const page = { items: [], loaded: true, complete: true, loading: false, emptyAllowed: true };
const empty = { value: [], loading: false };

it.each([
  ["Artifacts", <ArtifactListView view={{ t, page, disconnected: false }} onMore={() => {}} />, t("panel.emptyList")],
  ["Attachments", <AttachmentListView t={t} state={page} disconnected={false} />, t("panel.emptyList")],
  ["Services", <DefinitionListView t={t} kind="service" resource={{ ...empty, value: new Map() }} disconnected={false} />, t("panel.emptyList")],
  ["Schedules", <DefinitionListView t={t} kind="schedule" resource={{ ...empty, value: new Map() }} disconnected={false} />, t("panel.emptyList")],
  ["Context Commands", <ContextCommandsView t={t} state={page} disconnected={false} />, t("panel.emptyList")],
] as const)("renders %s with one muted empty line", (_label, view, title) => {
  const root = document.createElement("div");
  try {
    act(() => render(view, root));
    const section = root.querySelector("section")!;
    expect([...section.querySelectorAll("p")].map(line => line.textContent)).toEqual([title]);
    expect(section.querySelector("svg")).toBeNull();
  } finally { act(() => render(null, root)); }
});

it.each([
  { name: "initial failure", loaded: false, complete: false, error: { kind: "owner", code: "busy", diagnosticText: "Refused" }, label: "section.readFailed" },
  { name: "refreshing accepted empty", loaded: true, complete: true, loading: true },
  { name: "refresh failure over accepted empty", loaded: true, complete: true, error: { kind: "owner", code: "busy", diagnosticText: "Refused" }, label: "activity.refreshFailed" },
  { name: "expired empty partial cut", loaded: true, complete: false, error: { kind: "owner", code: "cursor_expired", diagnosticText: "Expired" }, label: "activity.refreshFailed" },
  // A lost connection is the status bar's fact: no sentence is inserted (#603).
  { name: "transport loss over accepted empty", loaded: true, complete: true, disconnected: true },
] as const)("does not render artifact Empty during $name", scenario => {
  const root = document.createElement("div");
  const { name: _name, ...cut } = scenario;
  try {
    act(() => render(<ArtifactListView view={{ t, page: { ...page, ...cut, emptyAllowed: false },
      disconnected: "disconnected" in scenario }} onMore={() => {}} />, root));
    expect(root.querySelector('[data-section-slot="status"]')?.textContent).toBe(scenario.label ? t(scenario.label) : undefined);
    expect(root.textContent).not.toContain(t("panel.emptyList"));
  } finally { act(() => render(null, root)); }
});

it("replaces a five-row preview with that section alone and restores the opener on Back", () => {
  const root = document.body.appendChild(document.createElement("div"));
  const rows = Array.from({ length: 6 }, (_, i): ListRowSpec => ({ family: "list", id: `artifact-${i}`, title: `Report ${i + 1}`, mark: { kind: "icon", icon: "nav.conversation" }, target: { kind: "open", open: () => {} } }));
  const button = (label: string) => [...root.querySelectorAll("button")].find(node => (node.getAttribute("aria-label") ?? node.textContent) === label)!;
  const show = (current: typeof rows | undefined) => render(<SectionPages tabLabel="Outputs">
    {current && <Section t={t} subject="artifacts" spec={{ title: "Artifacts", state: current.length ? "ready" : "empty", rows: current, count: countFact(current.length) }} />}
    <Section t={t} subject="attachments" spec={{ title: "Attachments", state: "empty", rows: [] }} />
  </SectionPages>, root);
  try {
    act(() => show(rows));
    expect(root.textContent).not.toContain("Report 6");
    act(() => button(t("panel.showAll", { n: 1 })).click());
    expect(root.textContent).toContain("Report 6");
    expect(root.textContent).not.toContain("Attachments");
    expect(document.activeElement).toBe(button(t("panel.backToTab", { tab: "Outputs" })));
    act(() => button(t("panel.backToTab", { tab: "Outputs" })).click());
    expect(root.textContent).toContain("Attachments");
    expect(root.textContent).not.toContain("Report 6");
    expect(document.activeElement).toBe(button(t("panel.showAll", { n: 1 })));
    act(() => button(t("panel.showAll", { n: 1 })).click());
    act(() => show([]));
    expect(button(t("panel.backToTab", { tab: "Outputs" }))).toBeDefined();
    expect(root.textContent).toContain(t("panel.emptyList"));
    expect(root.textContent).not.toContain("Attachments");
    act(() => show(undefined));
    expect(root.textContent).toContain("Attachments");
  } finally { act(() => render(null, root)); root.remove(); }
});


it("shows every accepted row and continuation outside a panel page owner", () => {
  const root = document.createElement("div");
  const rows = Array.from({ length: 6 }, (_, i): ListRowSpec => ({ family: "list", id: `${i}`, title: `Report ${i + 1}`, mark: { kind: "icon", icon: "nav.conversation" }, target: { kind: "none" } }));
  try {
    act(() => render(<Section t={t} subject="artifacts" spec={{ title: "Reports", state: "ready", rows, more: { hidden: "unknown", open: () => {} } }} />, root));
    expect(root.textContent).toContain("Report 6");
    expect(root.textContent).toContain(t("section.showMore"));
    expect(root.querySelector('[data-section-slot="show-all"]')).toBeNull();
  } finally { act(() => render(null, root)); }
});

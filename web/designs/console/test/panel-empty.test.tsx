// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { render } from "preact";
import { expect, it } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { rowButton, readOnlyRow } from "../system/components/ListRow";
import { Section, SectionPages, sectionRow } from "../system/components/Section";

import { ArtifactListView } from "../screens/ArtifactPanel";
import { AttachmentListView, ContextCommandsView } from "../screens/Conversation";
import { DefinitionListView } from "../screens/SchedulePanel";
import { SidePanelWorkSection, workListSections } from "../screens/SidePanelLists";

const t = translator("ja");
const page = { items: [], loaded: true, complete: true, loading: false, emptyAllowed: true };
const empty = { value: [], loading: false };

it.each([
  ["Artifacts", <ArtifactListView view={{ t, page, disconnected: false }} onMore={() => {}} />, t("artifact.empty")],
  ["Attachments", <AttachmentListView t={t} state={page} disconnected={false} />, t("panel.empty.attachments")],
  ["Running", <SidePanelWorkSection section={workListSections[0]} rows={[]} resource={empty} disconnected={false} partial={false} t={t} />, t("schedule.none")],
  ["Pending", <SidePanelWorkSection section={workListSections[1]} rows={[]} resource={empty} disconnected={false} partial={false} t={t} />, t("schedule.none")],
  ["Services", <DefinitionListView t={t} kind="service" resource={{ ...empty, value: new Map() }} disconnected={false} />, t("service.empty")],
  ["Schedules", <DefinitionListView t={t} kind="schedule" resource={{ ...empty, value: new Map() }} disconnected={false} />, t("schedule.empty")],
  ["Context Commands", <ContextCommandsView t={t} state={page} disconnected={false} />, t("contextCommands.empty")],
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
  { name: "initial failure", loaded: false, complete: false, error: { kind: "owner", code: "busy", message: "Refused" }, label: "artifact.failed" },
  { name: "refreshing accepted empty", loaded: true, complete: true, loading: true },
  { name: "refresh failure over accepted empty", loaded: true, complete: true, error: { kind: "owner", code: "busy", message: "Refused" }, label: "activity.refreshFailed" },
  { name: "expired empty partial cut", loaded: true, complete: false, error: { kind: "owner", code: "cursor_expired", message: "Expired" }, label: "activity.refreshFailed" },
  { name: "transport loss over accepted empty", loaded: true, complete: true, disconnected: true, label: "activity.refreshFailed" },
] as const)("does not render artifact Empty during $name", scenario => {
  const root = document.createElement("div");
  const { name: _name, ...cut } = scenario;
  try {
    act(() => render(<ArtifactListView view={{ t, page: { ...page, ...cut, emptyAllowed: false },
      disconnected: "disconnected" in scenario }} onMore={() => {}} />, root));
    expect(root.querySelector('[role="status"]')?.textContent).toBe(scenario.label ? t(scenario.label) : undefined);
    expect(root.textContent).not.toContain(t("artifact.empty"));
  } finally { act(() => render(null, root)); }
});

it("replaces a five-row preview with that section alone and restores the opener on Back", () => {
  const root = document.body.appendChild(document.createElement("div"));
  const rows = Array.from({ length: 6 }, (_, i) => sectionRow(i, { id: `artifact-${i}`, title: `Report ${i + 1}`, target: rowButton(() => {}) }));
  const button = (label: string) => [...root.querySelectorAll("button")].find(node => (node.getAttribute("aria-label") ?? node.textContent) === label)!;
  const show = (current: typeof rows | undefined) => render(<SectionPages>
    {current && <Section title="Artifacts" empty={!current.length ? "No artifacts" : undefined}
      list={{ id: "artifacts", rows: current, count: current.length, showAll: n => `Show all (${n})`, back: "Back" }} />}
    <Section title="Attachments" empty="No attachments" />
  </SectionPages>, root);
  try {
    act(() => show(rows));
    expect(root.textContent).not.toContain("Report 6");
    act(() => button("Show all (6)").click());
    expect(root.textContent).toContain("Report 6");
    expect(root.textContent).not.toContain("Attachments");
    expect(document.activeElement).toBe(button("Back"));
    act(() => button("Back").click());
    expect(root.textContent).toContain("Attachments");
    expect(root.textContent).not.toContain("Report 6");
    expect(document.activeElement).toBe(button("Show all (6)"));
    act(() => button("Show all (6)").click());
    act(() => show([]));
    expect(button("Back")).toBeDefined();
    expect(root.textContent).toContain("No artifacts");
    expect(root.textContent).not.toContain("Attachments");
    act(() => show(undefined));
    expect(root.textContent).toContain("Attachments");
  } finally { act(() => render(null, root)); root.remove(); }
});


it("shows every accepted row and continuation outside a panel page owner", () => {
  const root = document.createElement("div");
  const rows = Array.from({ length: 6 }, (_, i) => sectionRow(i, { id: `${i}`, title: `Report ${i + 1}`, leading: null, target: readOnlyRow }));
  try {
    act(() => render(<Section title="Reports" list={{ id: "reports", rows, showAll: () => "Show list", back: "Back",
      continuation: <button>Load more</button> }} />, root));
    expect(root.textContent).toContain("Report 6");
    expect(root.textContent).toContain("Load more");
    expect(root.textContent).not.toContain("Show list");
  } finally { act(() => render(null, root)); }
});

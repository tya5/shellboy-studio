// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { render } from "preact";
import { expect, it } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { ArtifactListView } from "../screens/ArtifactPanel";
import { AttachmentListView, ContextCommandsView } from "../screens/Conversation";
import { DefinitionListView } from "../screens/SchedulePanel";
import { SidePanelWorkSection, workListSections } from "../screens/SidePanelLists";

const t = translator("ja");
const page = { items: [], loaded: true, complete: true, loading: false, emptyAllowed: true };
const empty = { value: [], loading: false };

it.each([
  ["Artifacts", <ArtifactListView view={{ t, page, disconnected: false }} onMore={() => {}}>{null}</ArtifactListView>, t("artifact.empty")],
  ["Attachments", <AttachmentListView t={t} state={page} disconnected={false} />, t("panel.empty.attachments"), t("panel.empty.attachmentsBody")],
  ["Running", <SidePanelWorkSection section={workListSections[0]} rows={[]} resource={empty} disconnected={false} partial={false} t={t} />, t("schedule.none")],
  ["Pending", <SidePanelWorkSection section={workListSections[1]} rows={[]} resource={empty} disconnected={false} partial={false} t={t} />, t("schedule.none")],
  ["Services", <DefinitionListView t={t} kind="service" resource={{ ...empty, value: new Map() }} disconnected={false} />, t("service.empty")],
  ["Schedules", <DefinitionListView t={t} kind="schedule" resource={{ ...empty, value: new Map() }} disconnected={false} />, t("schedule.empty")],
  ["Context Commands", <ContextCommandsView t={t} state={page} disconnected={false} />, t("contextCommands.empty")],
] as const)("renders %s with the compact icon, title and optional body", (_label, view, title, body?) => {
  const root = document.createElement("div");
  try {
    act(() => render(view, root));
    const card = root.querySelector(".empty-compact");
    expect(card?.querySelector(".icon-small")?.getAttribute("aria-hidden")).toBe("true");
    expect(card?.querySelector(".empty-compact-what")?.textContent).toBe(title);
    expect(card?.querySelector(".empty-compact-how")?.textContent).toBe(body);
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
      disconnected: "disconnected" in scenario }} onMore={() => {}}>{null}</ArtifactListView>, root));
    expect(root.querySelector('[role="status"]')?.textContent).toBe(scenario.label ? t(scenario.label) : undefined);
    expect(root.querySelector(".empty-compact")).toBeNull();
  } finally { act(() => render(null, root)); }
});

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
const page = { items: [], loaded: true, complete: true, loading: false };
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

it("keeps a complete accepted empty artifact list beside the refresh warning", () => {
  const root = document.createElement("div");
  try {
    const error = { kind: "owner", code: "cursor_expired", message: "Retained cut expired" } as const;
    const draw = (loaded: boolean, complete: boolean) => act(() => render(
      <ArtifactListView view={{ t, page: { ...page, loaded, complete, error }, disconnected: false }} onMore={() => {}}>{null}</ArtifactListView>, root));
    draw(false, false);
    expect(root.querySelector('[role="status"]')?.textContent).toBe(t("artifact.failed"));
    expect(root.querySelector(".empty-compact")).toBeNull();
    draw(true, false);
    expect(root.querySelector(".empty-compact")).toBeNull();
    draw(true, true);
    expect(root.querySelector('[role="status"]')?.textContent).toBe(t("activity.refreshFailed"));
    expect(root.querySelector(".empty-compact-what")?.textContent).toBe(t("artifact.empty"));
  } finally { act(() => render(null, root)); }
});

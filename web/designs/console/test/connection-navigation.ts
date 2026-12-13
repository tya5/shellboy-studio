import { act } from "preact/test-utils";
import type { Translate } from "../../../ui-core/src";

export function connectionButton(root: ParentNode, label: string) {
  const button = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === label);
  if (!button) throw new Error(`Missing connection control: ${label}`);
  return button;
}

export function connectionRowButton(root: ParentNode, name: string) {
  const row = [...root.querySelectorAll<HTMLElement>("[data-section] [data-row-family=list][data-panel-row-id]")]
    .find(row => row.dataset.panelRowId === name);
  const button = row?.querySelector<HTMLButtonElement>("[data-panel-row-trigger]");
  if (!button) throw new Error(`Missing connection row: ${name}`);
  return button;
}

export function openConnection(root: ParentNode, name: string) {
  act(() => connectionRowButton(root, name).click());
}

export function backToConnections(root: ParentNode, t: Translate) {
  act(() => connectionButton(root, t("panel.backToTab", { tab: t("set.section.connections") })).click());
}

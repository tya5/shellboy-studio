import { act } from "preact/test-utils";
import type { Translate } from "../../../ui-core/src";

export function connectionButton(root: ParentNode, label: string, match: "exact" | "row" = "exact") {
  const button = [...root.querySelectorAll("button")].find(button => {
    const name = button.textContent?.trim() ?? "";
    return match === "row" ? name.startsWith(label) : name === label;
  });
  if (!button) throw new Error(`Missing connection control: ${label}`);
  return button;
}

export function openConnection(root: ParentNode, name: string) {
  act(() => connectionButton(root, name, "row").click());
}

export function backToConnections(root: ParentNode, t: Translate) {
  act(() => connectionButton(root, t("panel.backToTab", { tab: t("set.section.connections") })).click());
}

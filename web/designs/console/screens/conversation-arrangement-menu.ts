import type { AppModel } from "../../../ui-core/src/model";
import { currentPane, hasMultiplePanes, type SplitDirection } from "../../../ui-core/src/arrangement";
import type { MenuEntry, MenuItem } from "../system/components/Menu";

export function focusConversationTab(id: string): void {
  queueMicrotask(() => {
    const tab = document.querySelector<HTMLElement>(`[data-conversation-tab="${CSS.escape(id)}"]`);
    (tab ?? document.querySelector<HTMLElement>("[data-conversation-header] h1"))?.focus({ preventScroll: true });
  });
}

export function conversationArrangementMenu(model: AppModel, id: string, admit: (run: () => void) => void = run => run()): MenuEntry[] {
  const t = model.t.value;
  const item = (kind: "place" | SplitDirection): MenuItem => {
    const row: MenuItem = { key: kind === "place" ? "open-in-tab" : `open-${kind}`, icon: kind === "place" ? "document.openInTab" : kind === "right" ? "document.openRight" : "document.openBelow",
      label: t(kind === "place" ? "convo.openInTab" : kind === "right" ? "convo.openRight" : "convo.openBelow") };
    return { ...row, capture: () => {
      const select = model.captureConversationPlacement(id, kind);
      if (!select || kind === "place" && model.selectedId.peek() === id) return;
      return { ...row, onSelect: () => admit(() => { select(); }) };
    } };
  };
  return [item("place"), item("right"), item("below")];
}

export function conversationMergeEntry(model: AppModel): MenuItem | undefined {
  if (!hasMultiplePanes(model.arrangement.value)) return;
  return { key: "merge-columns", icon: "document.mergeColumns", label: model.t.value("convo.mergeColumns"), onSelect: () => {
    if (model.conversationTabAct({ kind: "merge" })) focusConversationTab(currentPane(model.arrangement.peek()!).selected);
  } };
}

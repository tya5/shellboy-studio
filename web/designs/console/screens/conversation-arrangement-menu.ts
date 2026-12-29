import type { AppModel } from "../../../ui-core/src/model";
import { currentPane } from "../../../ui-core/src/arrangement";
import type { MenuEntry, MenuItem } from "../system/components/Menu";

export function focusConversationTab(id: string): void {
  queueMicrotask(() => {
    const tab = document.querySelector<HTMLElement>(`[data-conversation-tab="${CSS.escape(id)}"]`);
    (tab ?? document.querySelector<HTMLElement>("[data-conversation-header] h1"))?.focus({ preventScroll: true });
  });
}

export function conversationArrangementMenu(model: AppModel, id: string, admit: (run: () => void) => void = run => run()): MenuEntry[] {
  const t = model.t.value;
  const item = (kind: "place" | "right"): MenuItem => {
    const row: MenuItem = { key: kind === "place" ? "open-in-tab" : "open-right", icon: kind === "place" ? "document.openInTab" : "document.openRight",
      label: t(kind === "place" ? "convo.openInTab" : "convo.openRight") };
    return { ...row, capture: () => {
      const select = model.captureConversationPlacement(id, kind);
      if (!select || kind === "place" && model.selectedId.peek() === id) return;
      return { ...row, onSelect: () => admit(() => { select(); }) };
    } };
  };
  return [item("place"), item("right")];
}

export function conversationMergeEntry(model: AppModel): MenuItem | undefined {
  if ((model.arrangement.value?.columns.length ?? 0) < 2) return;
  return { key: "merge-columns", icon: "document.mergeColumns", label: model.t.value("convo.mergeColumns"), onSelect: () => {
    if (model.conversationTabAct({ kind: "merge" })) focusConversationTab(currentPane(model.arrangement.peek()!).selected);
  } };
}

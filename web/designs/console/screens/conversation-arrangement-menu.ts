import type { AppModel } from "../../../ui-core/src/model";
import { currentPane } from "../../../ui-core/src/arrangement";
import type { MenuEntry, MenuItem } from "../system/components/Menu";

export function focusConversationTab(id: string, composer = false): void {
  requestAnimationFrame(() => {
    const selector = composer ? `[data-conversation-thread="${CSS.escape(id)}"] [data-conversation-composer]` : `[data-conversation-tab="${CSS.escape(id)}"]`;
    const element = document.querySelector<HTMLElement>(selector);
    const target = composer ? element?.querySelector<HTMLElement>("textarea, [contenteditable=true]") : element;
    (target ?? document.querySelector<HTMLElement>("[data-conversation-header] h1"))?.focus({ preventScroll: true });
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
      return { ...row, onSelect: () => admit(() => { if (select() && kind === "right") focusConversationTab(id, true); }) };
    } };
  };
  const merge: MenuItem = { key: "merge-columns", icon: "document.mergeColumns", label: t("convo.mergeColumns") };
  return [item("place"), item("right"), { ...merge, capture: () => (model.arrangement.peek()?.columns.length ?? 0) > 1 ? {
    ...merge, onSelect: () => admit(() => {
      if (model.conversationTabAct({ kind: "merge" })) focusConversationTab(currentPane(model.arrangement.peek()!).selected);
    }),
  } : undefined }];
}

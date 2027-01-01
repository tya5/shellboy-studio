import type { AppModel } from "../../../ui-core/src/model";
import { currentPane, hasMultiplePanes, type TabMove, type SplitDirection } from "../../../ui-core/src/arrangement";
import type { MenuEntry, MenuItem } from "../system/components/Menu";
import { appTabEntries } from "./AppPane";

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
      // The document the current pane shows, of either kind, has nowhere to open; without tabs that is the Conversation.
      const state = model.arrangement.peek();
      if (!select || kind === "place" && (state ? currentPane(state).selected : model.selectedId.peek()) === id) return;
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

export function conversationTabMenu(model: AppModel, id: string, moved: () => void): MenuEntry[] {
  const placement = conversationArrangementMenu(model, id);
  const t = model.t.value;
  const rows = (["Left", "Right", "Next"] as const).flatMap(direction => {
    const key = `moveTab${direction}` as const;
    const row: MenuItem = { key, icon: `document.${key}`, label: t(`convo.${key}`) };
    const plan = (): TabMove | undefined => {
      const strips = model.conversationProjection.value?.panes;
      const at = strips?.findIndex(group => group.tabs.includes(id)) ?? -1;
      const group = strips?.[at];
      if (!strips || !group) return;
      const index = group.tabs.indexOf(id);
      const target = direction === "Next" ? (strips.length > 1 ? strips[(at + 1) % strips.length]!.tabs.at(-1) : undefined)
        : group.tabs[index + (direction === "Left" ? -1 : 1)];
      if (target) return { kind: "move", id, target, side: direction === "Left" ? "before" : "after" };
    };
    const capture = () => {
      const lease = model.captureTabMove(id), act = plan();
      if (!lease || !act || !lease.can(act)) return;
      return { ...row, onSelect: () => {
        if (plan()?.target === act.target && lease.commit(act)) { moved(); focusConversationTab(id); }
      } };
    };
    return capture() ? [{ ...row, capture }] : [];
  });
  const app = appTabEntries(model, id);
  const placementVisible = placement.some(entry => "capture" in entry && entry.capture?.());
  const group = (key: string, entries: MenuEntry[], below: boolean): MenuEntry[] => entries.length && below ? [{ key, separator: true }, ...entries] : entries;
  return [...placement, ...group("move-group", rows, placementVisible), ...group("app-group", app, placementVisible || rows.length > 0),
    ...(rows.length || app.length ? [{ key: "close-group", separator: true } as const] : [])];
}

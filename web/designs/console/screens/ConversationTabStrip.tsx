import type { ReadonlySignal } from "@preact/signals";
import { conversationTabMenu } from "./conversation-arrangement-menu";
import type { AppModel } from "../../../ui-core/src";
import type { ComponentProps } from "preact";
import { returnFocusAfterCommit, visibleFocusTarget } from "../system/focus";
import { arrangementIds, currentPane, isThreadDocument, type Pane } from "../../../ui-core/src/arrangement";
import { appTab, appTabEntries } from "./AppPane";
import { projectConversationTab } from "../../../ui-core/src/conversation-tab-presentation";
import { DocumentTabList, DocumentTabs } from "../system/components/DocumentTabs";

function projectTabs(model: AppModel, ids: readonly string[]) {
  const rows = model.conversationTabRows.value;
  return ids.map(id => isThreadDocument(id) ? projectConversationTab(id, rows.get(id), model.tabDeleted(id), model.t.value, model.lang.value) : appTab(model, id));
}

/** Closes a document; the focus goes to the one shown then. */
export function closeConversationTab(model: AppModel, id: string, focus: (id: string) => void): void {
  model.closeDocument(id);
  const arrangement = model.arrangement.peek();
  focus(arrangement ? currentPane(arrangement).selected : model.selectedId.peek() ?? "");
}

/** On the phone, a focus that went with what was left, or that its menu gave back, goes to the shown header: its title, or Back on an App's page. The page of no Thread has no title to take it. */
export function focusHeader(): void {
  const held = document.activeElement as HTMLElement | null;
  void returnFocusAfterCommit(() => [...document.querySelectorAll<HTMLElement>("header.top h1, header.top [data-page-back]")].find(target => target.textContent?.trim()) ?? null, visibleFocusTarget(held) ? document.querySelector("header.top [aria-haspopup=menu]") : held);
}

/** The list of open documents in a phone header's menu. `mode`: whether a chosen document takes the shown page's place. */
export function openDocuments(model: AppModel, selected: string, mode: "push" | "replace"): Omit<ComponentProps<typeof DocumentTabList>, "open" | "anchor" | "onClose"> {
  const t = model.t.value;
  return { tabs: projectTabs(model, arrangementIds(model.arrangement.value)), selected,
    label: t("convo.openTabs"), closeLabel: t("convo.closeTab"), rowMenuLabel: t("thread.rowMenu"), rowEntries: id => appTabEntries(model, id),
    select: id => model.conversationTabAct({ kind: "select", id }, mode), focus: focusHeader, close: id => closeConversationTab(model, id, focusHeader) };
}

export function ConversationTabStrip({ model, tabs, panel, identify, focus, currentStrip, draggedTab }: { model: AppModel; tabs: Pick<Pane, "tabs" | "selected">;
  draggedTab?: ReadonlySignal<string | undefined>; currentStrip?: boolean; panel: string; identify(id: string): string; focus(id: string): void }) {
  const t = model.t.value;
  return <DocumentTabs currentStrip={currentStrip} draggedTab={draggedTab?.value} tabs={projectTabs(model, tabs.tabs)} selected={tabs.selected} panel={panel} identify={identify}
    label={t("convo.openTabs")} closeLabel={t("convo.closeTab")} closeName={name => t("convo.closeNamedTab", { name })} rowMenuLabel={t("thread.rowMenu")}
    rowEntries={(id, dismiss) => conversationTabMenu(model, id, dismiss)} select={id => model.conversationTabAct({ kind: "select", id })} focus={focus} close={id => closeConversationTab(model, id, focus)} />;
}

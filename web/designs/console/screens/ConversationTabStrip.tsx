import type { ReadonlySignal } from "@preact/signals";
import { conversationTabMenu } from "./conversation-arrangement-menu";
import type { AppModel } from "../../../ui-core/src";
import { currentPane, isThreadDocument, type Pane } from "../../../ui-core/src/arrangement";
import { appTab } from "./AppPane";
import { projectConversationTab } from "../../../ui-core/src/conversation-tab-presentation";
import { DocumentTabs } from "../system/components/DocumentTabs";

export function ConversationTabStrip({ model, tabs, panel, identify, focus, currentStrip, draggedTab }: { model: AppModel; tabs: Pick<Pane, "tabs" | "selected">;
  draggedTab?: ReadonlySignal<string | undefined>; currentStrip?: boolean; panel: string; identify(id: string): string; focus(id: string): void }) {
  const t = model.t.value;
  const rows = model.conversationTabRows.value;
  const projected = tabs.tabs.map(id => isThreadDocument(id) ? projectConversationTab(id, rows.get(id), model.tabDeleted(id), t, model.lang.value) : appTab(model, id));
  return <DocumentTabs currentStrip={currentStrip} draggedTab={draggedTab?.value} tabs={projected} selected={tabs.selected} panel={panel} identify={identify}
    label={t("convo.openTabs")} closeLabel={t("convo.closeTab")} closeName={name => t("convo.closeNamedTab", { name })} rowMenuLabel={t("thread.rowMenu")}
    rowEntries={(id, dismiss) => conversationTabMenu(model, id, dismiss)} select={id => model.conversationTabAct({ kind: "select", id })} focus={focus} close={id => {
      model.closeDocument(id);
      const arrangement = model.arrangement.peek();
      const selected = arrangement && currentPane(arrangement).selected;
      if (selected) focus(selected);
    }} />;
}

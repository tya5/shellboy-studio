import type { AppModel } from "../../../ui-core/src";
import { projectConversationTab, type ConversationTabs } from "../../../ui-core/src/conversation-tabs";
import { DocumentTabs } from "../system/components/DocumentTabs";

export function ConversationTabStrip({ model, tabs, panel, identify, focus }: { model: AppModel; tabs: ConversationTabs;
  panel: string; identify(id: string): string; focus(id: string): void }) {
  const t = model.t.value;
  const rows = model.conversationTabRows.value;
  const projected = tabs.ids.map(id => projectConversationTab(id, rows.get(id), model.tabDeleted(id), t, model.lang.value));
  return <DocumentTabs tabs={projected} selected={tabs.selected} panel={panel} identify={identify}
    label={t("convo.openTabs")} closeLabel={t("convo.closeTab")} closeName={name => t("convo.closeNamedTab", { name })} rowMenuLabel={t("thread.rowMenu")}
    select={id => model.conversationTabAct({ kind: "reveal", id })} focus={focus} close={id => {
      model.conversationTabAct({ kind: "close", id });
      const selected = model.conversationTabs.peek()?.selected;
      if (selected) focus(selected);
    }} />;
}

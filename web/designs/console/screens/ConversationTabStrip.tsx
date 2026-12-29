import { useRef, useState } from "preact/hooks";
import type { AppModel } from "../../../ui-core/src";
import { projectConversationTab, type ConversationTabs } from "../../../ui-core/src/conversation-tabs";
import { Button, IconButton } from "../system/components/Button";
import { DetailActionMenu } from "../system/components/DetailActionMenu";
import { DocumentTabs } from "../system/components/DocumentTabs";
import { Popover } from "../system/components/Popover";

export function ConversationTabStrip({ model, tabs, panel, identify, focus }: { model: AppModel; tabs: ConversationTabs;
  panel: string; identify(id: string): string; focus(id: string): void }) {
  const t = model.t.value;
  const rows = model.conversationTabRows.value;
  const [list, setList] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const projected = tabs.ids.map(id => projectConversationTab(id, rows.get(id), model.tabDeleted(id), t, model.lang.value));
  const select = (id: string) => model.conversationTabAct({ kind: "reveal", id });
  const close = (id: string) => {
    setList(false);
    model.conversationTabAct({ kind: "close", id });
    const selected = model.conversationTabs.peek()?.selected;
    if (selected) focus(selected);
  };
  const label = t("convo.openTabs");
  return <DocumentTabs tabs={projected} selected={tabs.selected} panel={panel} identify={identify} label={label} select={select} close={close} focus={focus}
    end={tab => <IconButton class="document-tab-close" glyph="tab.close" label={t("convo.closeNamedTab", { name: tab.name })} onClick={() => close(tab.id)} />}
    trailing={<>
      <IconButton class="document-tab-list" glyph="document.openTabs" buttonRef={anchor} label={label} aria-haspopup="dialog" aria-expanded={list} onClick={() => setList(!list)} />
      <Popover open={list} anchor={anchor.current} onClose={() => setList(false)} className="menu-popover document-tab-popover" dialogLabel={label} focusOnOpen>
        {list && projected.map(tab => <div class="document-tab-list-row" key={tab.id}>
          <Button variant="plain" state={tab.deleted ? { kind: "unavailable" } : undefined} aria-current={tab.id === tabs.selected || undefined}
            label={tab.description ? `${tab.name}, ${tab.description}` : tab.name} onClick={() => { select(tab.id); setList(false); focus(tab.id); }}>
            <span>{tab.name}</span>
          </Button>
          <DetailActionMenu label={t("thread.rowMenu")} entries={[{ key: "close", icon: "tab.close", label: t("convo.closeTab"), onSelect: () => close(tab.id) }]} />
        </div>)}
      </Popover>
    </>} />;
}

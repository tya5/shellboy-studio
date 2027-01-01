import { useLayoutEffect, useRef } from "preact/hooks";
import type { AppModel } from "../../../ui-core/src";
import { routeDocument } from "../../../ui-core/src/arrangement";
import { Button } from "../system/components/Button";
import { ConversationHeader } from "../system/components/ConversationHeader";
import { Icon } from "../system/components/Icon";
import { appTabEntries, openApp } from "./AppPane";
import { closeConversationTab, focusHeader, openDocuments } from "./ConversationTabStrip";

/** The phone's header over an App's page: Back, and the document's menu. */
export function AppHeader({ model, id }: { model: AppModel; id: string }) {
  const t = model.t.value;
  const errors = openApp(model, id)?.errors.length ?? 0;
  const appEntries = appTabEntries(model, id);
  return <ConversationHeader phone errors={errors ? { count: errors, label: t("apps.errors", { n: errors }) } : undefined} label={t("thread.rowMenu")}
      documents={openDocuments(model, id, "replace")} entries={[...appEntries, ...(appEntries.length ? [{ key: "close-group", separator: true } as const] : []),
        { key: "close", icon: "tab.close", label: t("convo.closeTab"), onSelect: () => closeConversationTab(model, id, focusHeader) }]}>
    <Button variant="ghost" data-page-back onClick={() => model.leaveApp()}><Icon role="panel.back" size="small" /><span data-icon-label="">{t("nav.back")}</span></Button>
  </ConversationHeader>;
}

/**
 * On the phone an App is a page of its own. Coming to it or leaving it, a focus that went with the old page goes to Back,
 * or to the next page's heading. An App that Studio's start opened takes no focus: nobody asked for it on this page.
 */
export function useAppPage(model: AppModel, narrow: boolean) {
  const route = model.route.value;
  const before = useRef(route);
  useLayoutEffect(() => {
    const was = before.current;
    before.current = route;
    const shown = routeDocument(route);
    if (shown !== undefined && shown === model.startSelection?.opened.peek()) return;
    if (!narrow || (was.appName === undefined) === (route.appName === undefined)) return;
    focusHeader();
  }, [route]);
}

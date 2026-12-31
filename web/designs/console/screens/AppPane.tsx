import type { ComponentChildren, JSX } from "preact";
import type { AppModel } from "../../../ui-core/src";
import { appTabName, type OpenApp } from "../../../ui-core/src/apps";
import { standalonePath } from "../../../ui-core/src/app-launch-route";
import { documentRoute } from "../../../ui-core/src/arrangement";
import { AppFrameSlot, appFrameId } from "./AppFrames";
import { Button, IconButton } from "../system/components/Button";
import { DocumentTabPanel, type DocumentTab } from "../system/components/DocumentTabs";
import { LoadingRows } from "../system/components/LoadingRows";
import type { MenuEntry } from "../system/components/Menu";
import { Notice } from "../system/components/Notice";

/** The open App of a document key, if it is open. */
export function openApp(model: AppModel, id: string): OpenApp | undefined {
  const { appName, appQuery } = documentRoute(id);
  return appName === undefined ? undefined : model.apps.tabs.value.find(tab => tab.name === appName && tab.query === appQuery);
}

export function appTab(model: AppModel, id: string): DocumentTab {
  const tab = openApp(model, id), count = tab?.errors.length ?? 0;
  return { id, app: true, name: tab ? appTabName(tab) : documentRoute(id).appName!,
    ...(count && { mark: "error" as const, description: model.t.value("apps.errors", { n: count }) }) };
}

/** An App's entries in its tab menu: its Thread when that is archived or deleted, its errors, Reload or Reopen, and its own window. */
// The errors' state row: their count, and the last one as its reason.
export function appTabEntries(model: AppModel, id: string): MenuEntry[] {
  const t = model.t.value, apps = model.apps, tab = openApp(model, id);
  if (!tab) return [];
  const thread = tab.thread, title = tab.threadTitle ?? thread ?? "";
  return [
    ...(thread && tab.threadState === "archived" ? [{ key: "app-thread", icon: "nav.conversation" as const, label: t("apps.boundArchived", { title }),
      onSelect: () => model.navigate({ view: "conversation", threadId: thread }) }] : []),
    ...(tab.threadState === "missing" ? [{ key: "app-thread", icon: "nav.conversation" as const, label: t("apps.boundMissing", { title }), disabled: true, disabledReason: t("apps.threadMissing") }] : []),
    ...(tab.errors.length ? [{ key: "app-errors", icon: "status.error" as const, label: t("apps.errors", { n: tab.errors.length }), disabled: true, disabledReason: tab.errors.at(-1)!.message },
      ...(thread && tab.threadState === "ok" ? [{ key: "app-send", icon: "composer.send" as const, label: t("apps.sendErrors"), disabled: tab.send.kind === "sending", disabledReason: t("activity.actionPending"), onSelect: () => void apps.sendErrors(tab.name, tab.query) }] : []),
      { key: "app-clear", icon: "action.delete" as const, label: t("apps.dismissErrors"), onSelect: () => apps.dismissErrors(tab.name, tab.query) }] : []),
    { key: "app-reload", icon: "action.refresh", label: t(tab.launch ? "apps.reopenTab" : "apps.reloadTab"), disabled: !!tab.reloading, onSelect: () => void apps.reload(tab.id) },
    ...(tab.launchRefusal ? [] : [{ key: "app-standalone", icon: "app.open" as const, label: t("apps.openStandalone"), onSelect: () => { open(standalonePath(tab), "_blank", "noopener"); } }]),
  ];
}

/** A pane that shows an App: its tabs, and the App's page at the frame's slot. The App brings its own heading. */
export function AppPane({ model, id, paneId, geometry, activate, tabStrip, tabPanel }: { model: AppModel; id: string; paneId?: string; geometry?: JSX.CSSProperties;
  activate?(): void; tabStrip?: ComponentChildren; tabPanel?: { id: string; label: string } }) {
  const t = model.t.value;
  const tab = openApp(model, id);
  // The fixed slot: the result of the person's own Reload or Send, until they dismiss it.
  const result = tab && (tab.launchRefusal?.message ?? (tab.send.kind === "failed" ? tab.send.message : tab.send.kind === "sent" ? t("apps.sent") : undefined));
  // An address is asked, live or refused; only its own launch speaks for it.
  const { appName, appQuery } = documentRoute(id), launch = model.apps.launch.value;
  const refused = !tab && launch && launch.name === appName && launch.query === appQuery ? launch.refused : undefined;
  return <div id={paneId} class="convo" style={geometry} onPointerDownCapture={activate} onFocusCapture={activate}>
    {tabStrip}
    <DocumentTabPanel {...tabPanel} owns={tab && appFrameId(tab.id)}>
      {result && <Notice tone={tab.send.kind === "sent" ? undefined : "bad"} actions={<IconButton glyph="settings.close" label={t("apps.dismiss")} onClick={() => model.apps.dismissResult(tab.id)} />}>{result}</Notice>}
      {tab ? <AppFrameSlot key={tab.id} id={tab.id} /> : refused === undefined ? <LoadingRows label={t("common.loading")} />
        : <Notice tone="bad" actions={<><Button variant="retry" onClick={() => model.apps.retryLaunch()}>{t("action.retry")}</Button>
          <Button variant="ghost" onClick={() => model.closeDocument(id)}>{t("convo.closeTab")}</Button></>}>{refused}</Notice>}
    </DocumentTabPanel>
  </div>;
}

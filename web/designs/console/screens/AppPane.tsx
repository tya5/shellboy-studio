import type { ComponentChildren, JSX } from "preact";
import type { AppModel } from "../../../ui-core/src";
import { appTabName, type OpenApp } from "../../../ui-core/src/apps";
import { standalonePath } from "../../../ui-core/src/app-launch-route";
import { documentRoute } from "../../../ui-core/src/arrangement";
import { AppFrameSlot } from "./AppFrames";
import { Button, IconButton } from "../system/components/Button";
import { DocumentTabPanel, type DocumentTab } from "../system/components/DocumentTabs";
import { LoadingRows } from "../system/components/LoadingRows";
import type { MenuEntry } from "../system/components/Menu";
import { Notice } from "../system/components/Notice";
import { running } from "../system/connection-status";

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
export function appTabEntries(model: AppModel, id: string): MenuEntry[] {
  const t = model.t.value, apps = model.apps, tab = openApp(model, id);
  if (!tab) return [];
  const thread = tab.thread, title = tab.threadTitle ?? thread ?? "";
  return [
    ...(thread && tab.threadState === "archived" ? [{ key: "app-thread", icon: "nav.conversation" as const, label: t("apps.boundArchived", { title }),
      onSelect: () => model.navigate({ view: "conversation", threadId: thread }) }] : []),
    ...(tab.threadState === "missing" ? [{ key: "app-thread", icon: "nav.conversation" as const, label: t("apps.boundMissing", { title }), disabled: true, disabledReason: t("apps.threadMissing") }] : []),
    ...(tab.errors.length ? [{ key: "app-errors", icon: "status.error" as const, label: t("apps.errors", { n: tab.errors.length }), onSelect: () => apps.showErrors(tab.id) }] : []),
    { key: "app-reload", icon: "action.refresh", label: t(tab.launch ? "apps.reopenTab" : "apps.reloadTab"), disabled: !!tab.reloading, onSelect: () => void apps.reload(tab.id) },
    ...(tab.launchRefusal ? [] : [{ key: "app-standalone", icon: "app.open" as const, label: t("apps.openStandalone"), onSelect: () => { open(standalonePath(tab), "_blank", "noopener"); } }]),
  ];
}

/** A pane that shows an App: its tabs, and the App's page at the frame's slot. The App brings its own heading. */
export function AppPane({ model, id, paneId, geometry, activate, tabStrip, tabPanel }: { model: AppModel; id: string; paneId?: string; geometry?: JSX.CSSProperties;
  activate?(): void; tabStrip?: ComponentChildren; tabPanel?: { id: string; label: string } }) {
  const t = model.t.value;
  const tab = openApp(model, id);
  // The fixed slot: what the person asked for, the App's errors or the result of their own Reload or Send, until they dismiss it.
  const result = tab && (tab.launchRefusal?.message ?? (tab.send.kind === "failed" ? tab.send.message : tab.send.kind === "sent" ? t("apps.sent") : undefined));
  const dismiss = tab && <IconButton glyph="settings.close" label={t("apps.dismiss")} onClick={() => model.apps.dismissResult(tab.id)} />;
  const errors = tab?.errorsOpen && tab.errors.length ? tab.errors : undefined;
  const asked = !tab && model.apps.launch.value?.name === documentRoute(id).appName;
  return <div id={paneId} class="convo" style={geometry} onPointerDownCapture={activate} onFocusCapture={activate}>
    {tabStrip}
    <DocumentTabPanel {...tabPanel}>
      {tab && errors ? <Notice tone="bad" title={t("apps.errors", { n: errors.length })} actions={<>{tab.thread && tab.threadState !== "missing" && <Button variant="ghost"
        state={tab.send.kind === "sending" ? running(t("activity.actionPending")) : undefined} onClick={() => void model.apps.sendErrors(tab.name, tab.query)}>{t("apps.sendErrors")}</Button>}
        <Button variant="ghost" onClick={() => model.apps.dismissErrors(tab.name, tab.query)}>{t("apps.dismissErrors")}</Button>{dismiss}</>}>
        {errors.slice(-3).map((e, i) => <div key={i} class="mono caption">{e.kind}: {e.message}{e.where ? ` (${e.where})` : ""}</div>)}
        {!tab.thread || tab.threadState === "missing" ? <div class="caption">{t("apps.noThreadToSend")}</div> : null}
      </Notice> : result && <Notice tone={tab.send.kind === "sent" ? undefined : "bad"} actions={dismiss}>{result}</Notice>}
      {tab ? <AppFrameSlot key={tab.id} id={tab.id} /> : asked ? <LoadingRows label={t("common.loading")} />
        : <Notice actions={<><Button variant="primary" onClick={() => model.navigate(documentRoute(id))}>{t("apps.open")}</Button>
          <Button variant="ghost" onClick={() => model.closeDocument(id)}>{t("convo.closeTab")}</Button></>} />}
    </DocumentTabPanel>
  </div>;
}

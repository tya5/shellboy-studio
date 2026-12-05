import { CorePathPicker, pathPickerOwner, type PathPickerModel } from "./CorePathPicker";
import { GuideRegistrationView } from "./GuideRegistration";
import { Rich } from "./Rich";
import { appTabKey } from "../../../ui-core/src/apps";
import { useEffect, useRef, useState } from "preact/hooks";
import { APP_TEMPLATES, formatRoute, readAppMessage, validAppInstance, type AppModel, type DesignContext, type OpenApp } from "../../../ui-core/src";
import { AppCard } from "../system/components/AppCard";
import { AppFrame } from "../system/components/AppFrame";
import { SectionNav, type SectionNavItem } from "../system/components/SectionNav";
import { AppRequest } from "../system/components/AppRequest";
import { Button, IconButton } from "../system/components/Button";
import { Disclosure } from "../system/components/Disclosure";
import { Field } from "../system/components/Field";
import { EmptyState } from "../system/components/EmptyState";
import { LoadingRows } from "../system/components/LoadingRows";
import { Notice } from "../system/components/Notice";

function Alerts({ model, tab }: { model: AppModel; tab: OpenApp }) {
  const t = model.t.value;
  const apps = model.apps;
  const count = tab.errors.length;
  return (
    <div class="apps-alerts">
      {tab.threadState === "missing" ? <Notice tone="wait">{t("apps.threadMissing")}</Notice> : null}
      {tab.threadState === "archived" ? <Notice>{t("apps.threadArchived")}</Notice> : null}
      {count > 0 ? (
        <Notice
          tone="bad"
          title={t("apps.errors", { n: count })}
          actions={
            <>
              {tab.thread && tab.threadState !== "missing" ? <Button variant="ghost" disabled={tab.send.kind === "sending"} disabledReason={t("activity.actionPending")} onClick={() => void apps.sendErrors(tab.name, tab.instance)}>{t("apps.sendErrors")}</Button> : null}
              <IconButton glyph="settings.close" label={t("apps.dismiss")} onClick={() => apps.dismissErrors(tab.name, tab.instance)} />
            </>
          }
        >
          {tab.errors.slice(-3).map((e, i) => (
            <div key={i} class="mono caption">{e.kind}: {e.message}{e.where ? ` (${e.where})` : ""}</div>
          ))}
          {!tab.thread || tab.threadState === "missing" ? <div class="caption">{t("apps.noThreadToSend")}</div> : null}
        </Notice>
      ) : null}
      {tab.send.kind === "sent" ? <Notice>{t("apps.sent")}</Notice> : null}
      {tab.send.kind === "failed" ? <Notice tone="bad">{t("apps.sendFailed", { message: tab.send.message })}</Notice> : null}
    </div>
  );
}

function AppNames({ name, names }: { name: string; names: readonly string[] }) {
  return names.length ? <div class="app-names">{names.map((value) => <a key={value} class="nav-link" href={formatRoute({ view: "apps", appName: name, appInstance: value })}>{value}</a>)}</div> : null;
}

function OpenNamed({ model, name }: { model: AppModel; name: string }) {
  const t = model.t.value;
  const [value, setValue] = useState("");
  const valid = validAppInstance(value);
  return <Disclosure><summary>{t("apps.openNamed")}</summary><form class="fieldrow" onSubmit={event => {
    event.preventDefault();
    if (valid) model.navigate({ view: "apps", appName: name, appInstance: value });
  }}><Field ariaLabel={t("apps.nameLabel")} value={value} onInput={event => setValue(event.currentTarget.value)} />
    <Button type="submit" disabled={!valid} disabledReason={t("apps.invalidName")} reasonSlot>{t("apps.open")}</Button>
  </form></Disclosure>;
}

function AppFolderField({ model, cwd, onChange }: { model: PathPickerModel; cwd: string; onChange(cwd: string): void }) {
  const t = model.t.value;
  const owner = pathPickerOwner(model);
  const browse = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  return <div class="stack">
    <Field ariaLabel={t("apps.cwd")} value={cwd} onInput={event => onChange(event.currentTarget.value)} />
    {owner ? <Button buttonRef={browse} variant="ghost" onClick={() => setPicking(true)}>{t("picker.browse")}</Button>
      : <span class="muted caption">{t("picker.remote")}</span>}
    {picking && <CorePathPicker model={model} kind="folder" initial={cwd} onChoose={choice => onChange(choice.path)}
      onClose={() => setPicking(false)} returnFocus={() => browse.current} />}
  </div>;
}

function AppList({ context }: { context: DesignContext }) {
  const model = context.model;
  const t = model.t.value;
  const apps = model.apps;
  const list = apps.list.value;
  const cards = list.apps;
  const rows = model.rowById.value;
  const failed = apps.openError.value;
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState("");
  // A Thread without a known title is named by its id, which is machine text.
  const boundNote = (thread: string) => {
    const title = rows.get(thread)?.summary.title;
    return title !== undefined ? t("apps.bound", { title }) : <Rich text={t("apps.bound", { title: `\`${thread.slice(0, 8)}\`` })} />;
  };
  const submission = model.appRequestState.value;
  const templates = APP_TEMPLATES.map((x) => ({ id: x.id, title: x.title[model.lang.value], draft: x.draft[model.lang.value] }));
  return (
    <div class="apps-list">
      <div class="head">
        <h1>{t("view.apps")}</h1>
        <div class="app-list-actions">{list.thread !== undefined ? <IconButton glyph="action.retry" label={t("common.refresh")} disabled={!list.canRefresh} disabledReason={t("common.loadingRows")} onClick={() => list.thread !== undefined && void apps.refresh(list.thread)} /> : null}<Button variant="primary" aria-pressed={creating} onClick={() => { setDraft(""); setCreating(!creating); }}>{t("apps.new")}</Button></div>
      </div>
      {creating ? <AppRequest key={draft} title={t("apps.createTitle")} requestLabel={t("apps.request")} cwdLabel={t("apps.cwd")} reviewLabel={t("apps.preview")} previewLabel={t("apps.previewLabel")} sendLabel={t("apps.createSend")} prompt={t("apps.prompt")} busy={submission === "sending"} disabled={model.connection.value !== "connected" || submission === "unconfirmed"} blockedReason={t(submission === "sending" ? "activity.actionPending" : model.connection.value !== "connected" ? "activity.actionDisconnected" : "activity.actionUnconfirmed")} requestReason={t("apps.enterRequest")} folderReason={t("apps.chooseFolder")} formatAccepted={thread => t("apps.createAccepted", { thread })} folderField={(cwd, onChange) => <AppFolderField model={model} cwd={cwd} onChange={onChange} />} defaultCwd={model.selectedRow.value?.summary.cwd ?? ""} templates={templates} templatesLabel={t("apps.templates")} initialDraft={draft} onSend={(text, cwd) => model.createAppRequest(text, cwd)} /> : null}
      {failed ? <Notice tone="bad">{t("apps.openFailed", { name: failed.name, message: failed.message })}</Notice> : null}
      {list.error ? <Notice tone="bad">{list.loaded ? t("activity.refreshFailed") : t("common.readError", { message: list.error.message })}</Notice> : null}
      {list.loading && !list.loaded && !list.error ? <LoadingRows label={t("common.loading")} /> : null}
      {list.complete && cards.length === 0 ? <><EmptyState role="empty.apps" title={t("apps.empty")} body={t("apps.emptyBody")} /><div>{t("apps.templates")}<div class="app-templates">{templates.map((item) => <Button key={item.id} variant="ghost" onClick={() => { setDraft(item.draft); setCreating(true); }}>{item.title}</Button>)}</div></div></> : null}
      {cards.length > 0 ? (
        <div class="grid">
          {cards.map((a) => (
            <AppCard key={a.name}
              title={a.title}
              name={a.name}
              href={formatRoute({ view: "apps", appName: a.name })}
              note={list.thread === undefined
                ? (a.threadTitle === undefined ? null : t("apps.bound", { title: a.threadTitle }))
                : a.thread ? boundNote(a.thread) : t("apps.unbound")}
            ><AppNames name={a.name} names={a.instances} /><OpenNamed model={model} name={a.name} /></AppCard>
          ))}
        </div>
      ) : null}
      {list.next !== undefined ? <Button variant="list-action" disabled={!list.canShowMore} disabledReason={t("common.loadingRows")} onClick={() => void apps.more()}>{t("apps.more")}</Button> : null}
      <GuideRegistrationView context={context} collapsed />
    </div>
  );
}

/**
 * Stays mounted once anything is open, so apps keep running in any view. Only messages from an app's own
 * frame count; their text is shown as text. This is also the relay for the app API.
 */
export function AppsHost({ context, narrow }: { context: DesignContext; narrow: boolean }) {
  const model = context.model;
  const t = model.t.value;
  const apps = model.apps;
  const route = model.route.value;
  const tabs = apps.tabs.value;
  const theme = context.prefs.value.theme;
  const frames = useRef(new Map<string, HTMLIFrameElement>());
  const showing = route.view === "apps";
  const current = showing ? route.appName : undefined;
  const instance = showing ? route.appInstance : undefined;

  useEffect(() => {
        // An opaque origin has no name to target, so "*": it goes to this frame's window and nowhere else.
    const send = (frame: HTMLIFrameElement, message: Record<string, unknown>) => frame.contentWindow?.postMessage({ shellboy: true, ...message }, "*");
    for (const tab of apps.tabs.peek()) {
      const frame = frames.current.get(appTabKey(tab.name, tab.instance));
      if (frame) send(frame, { type: "theme", theme });
    }
    const onMessage = (e: MessageEvent) => {
      // The frame identifies the app, never anything the page says.
      const tab = apps.tabs.peek().find((x) => frames.current.get(appTabKey(x.name, x.instance))?.contentWindow === e.source);
      if (!tab || e.origin !== "null") return;
      const frame = frames.current.get(appTabKey(tab.name, tab.instance));
      const message = readAppMessage(e.data);
      if (!frame || !message) return;
      if (message.type === "error") apps.report(tab.name, message, tab.instance);
      else if (message.type === "ready") { send(frame, { type: "theme", theme }); send(frame, { type: "instance", instance: tab.instance ?? null }); }
      else void apps.call(tab.name, message.op, message.args, tab.instance).then((reply) => {
        if (message.op === "app.info" && reply.ok && typeof reply.result === "object" && reply.result !== null) {
          reply = { ...reply, result: { ...reply.result, instance: tab.instance ?? null } };
        }
        send(frame, { type: "reply", id: message.id, ...reply });
      });
    };
    addEventListener("message", onMessage);
    return () => removeEventListener("message", onMessage);
  }, [apps, theme]);

  if (!showing && tabs.length === 0) return null;
  const open = tabs.find((x) => x.name === current && x.instance === instance);
  const showLibrary = current === undefined || !open;
  const sections: SectionNavItem[] = [{ key: "all", href: formatRoute({ view: "apps" }), role: "nav.apps", label: t("apps.all"), current: showLibrary }, ...tabs.map(tab => {
    const selected = tab === open;
    const title = tab.instance ? `${tab.title}: ${tab.instance}` : tab.title;
    return {
      key: appTabKey(tab.name, tab.instance), role: "nav.apps" as const, label: title, current: selected,
      href: formatRoute({ view: "apps", appName: tab.name, appInstance: tab.instance }),
      status: tab.errors.length ? t("apps.errors", { n: tab.errors.length }) : undefined,
      close: { label: t("apps.close", { name: title }), run: () => {
        apps.close(tab.name, tab.instance);
        if (selected) model.navigate({ view: "apps" });
      } },
    };
  })];
  return (
    <div class={showing ? "apps-host" : "apps-host off"}>
      <div class="subview apps-section-layout">
      {showing ? <div class="subview-nav"><SectionNav title={t("view.apps")} items={sections} disclosure={{ narrow,
        collapsed: !!context.prefs.value.sectionNavCollapsed?.apps,
        setCollapsed: apps => context.setPrefs({ sectionNavCollapsed: { ...context.prefs.value.sectionNavCollapsed, apps } }),
        show: t("sections.expand"), hide: t("sections.collapse"), close: t("common.close"),
        errorLabel: sections.some(item => item.status) ? t("apps.openErrors") : undefined,
      }} /></div> : null}
      <div class="apps-section-content">
      {open && apps.openError.value?.name === open.name ? <Notice tone="bad">{t("apps.openFailed", { name: open.name, message: apps.openError.value.message })}</Notice> : null}
      {open ? <div class="apps-toolbar"><strong>{open.instance ? `${open.title}: ${open.instance}` : open.title}</strong><Button variant="ghost" onClick={() => void apps.reload(open.name, open.instance)}>{t("apps.reloadTab")}</Button></div> : null}
      {open ? <Alerts model={model} tab={open} /> : null}
      {showLibrary ? <AppList context={context} /> : null}
      {tabs.map((tab) => (
        <AppFrame
          key={`${appTabKey(tab.name, tab.instance)}:${tab.url}`}
          title={tab.title}
          url={tab.url}
          hidden={tab.name !== current || tab.instance !== instance}
          frameRef={(el) => {
            if (el) frames.current.set(appTabKey(tab.name, tab.instance), el);
            else frames.current.delete(appTabKey(tab.name, tab.instance));
          }}
        />
      ))}
      </div>
      </div>
    </div>
  );
}

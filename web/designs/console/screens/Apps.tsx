import { displayThreadTitle } from "../../../ui-core/src/threads";
import { subjectState } from "./panel-read";
import { AppTabToolbar } from "./AppTabToolbar";
import { useAppFrameRelay } from "./app-frame-relay";
import { AppLaunch } from "./AppLaunch";
import { CorePathPicker, type PathPickerModel } from "./CorePathPicker";
import { Rich } from "../system/InlineText";
import { useThreadRows } from "./thread-rows";
import { appTabKey, appTabName } from "../../../ui-core/src/apps";
import { useContext, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { APP_TEMPLATES, formatRoute, type AppModel, type DesignContext, type OpenApp } from "../../../ui-core/src";
import { AppCard } from "../system/components/AppCard";
import { ACTION_PENDING, ConnectionStatus, LOST_CONNECTION, UNAVAILABLE, blocked, control, pageBlock, running } from "../system/connection-status";
import { AppFrame } from "../system/components/AppFrame";
import { PhoneSectionOpener, SectionNav, type SectionNavItem } from "../system/components/SectionNav";
import { AppRequest } from "../system/components/AppRequest";
import { Button, IconButton } from "../system/components/Button";
import { Field } from "../system/components/Field";
import { EmptyState } from "../system/components/EmptyState";
import { LoadingRows } from "../system/components/LoadingRows";
import { Notice } from "../system/components/Notice";
import { pathBrowseOwner, pathBrowseUnavailable } from "../../../ui-core/src/owner-connection";
import { panelPageState } from "../../../ui-core/src/accepted-page";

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
              {tab.thread && tab.threadState !== "missing" ? <Button variant="ghost" state={tab.send.kind === "sending" ? running(t("activity.actionPending")) : undefined} onClick={() => void apps.sendErrors(tab.name, tab.query)}>{t("apps.sendErrors")}</Button> : null}
              <IconButton glyph="settings.close" label={t("apps.dismiss")} onClick={() => apps.dismissErrors(tab.name, tab.query)} />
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
      {tab.send.kind === "failed" ? <Notice tone="bad">{tab.send.message}</Notice> : null}
    </div>
  );
}

export function AppFolderField({ model, cwd, onChange, label, error }: { model: PathPickerModel; cwd: string; label?: string; error?: string; onChange(cwd: string): void }) {
  const t = model.t.value;
  const owner = pathBrowseOwner(model.data);
  const browse = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  return <div class="stack">
    <Field ariaLabel={label ?? t("apps.cwd")} label={label} error={error} value={cwd} onInput={event => onChange(event.currentTarget.value)} />
    {owner ? <Button buttonRef={browse} variant="ghost" onClick={() => setPicking(true)}>{t("picker.browse")}</Button>
      : <span class="muted caption">{t(pathBrowseUnavailable(model.data))}</span>}
    {picking && <CorePathPicker model={model} kind="folder" initial={cwd} onChoose={choice => onChange(choice.path)}
      onClose={() => setPicking(false)} returnFocus={() => browse.current} />}
  </div>;
}

function AppList({ context, onCard }: { context: DesignContext; onCard(name: string, opener: HTMLAnchorElement): void }) {
  const phoneOpener = useContext(PhoneSectionOpener);
  const connectionStatus = useContext(ConnectionStatus);
  const model = context.model;
  const t = model.t.value;
  const apps = model.apps;
  const list = apps.list.value;
  const cards = list.apps;
  const shown = useThreadRows(model.data, list.thread === undefined ? [] : [...new Set(cards.flatMap(card => card.thread ?? []))]);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState("");
  // Opening the form from a focused opener moves focus into its request field; Cancel leaves with the form, so focus
  // returns to New app, which is ready again (Studio issue 658).
  const newApp = useRef<HTMLButtonElement>(null);
  const requestField = useRef<HTMLTextAreaElement>(null);
  const focusAfter = useRef<"request" | "opener">();
  const open = (next: string, opener: EventTarget | null) => {
    focusAfter.current = document.activeElement === opener ? "request" : undefined;
    setDraft(next); setCreating(true);
  };
  const cancel = () => { focusAfter.current = "opener"; setCreating(false); };
  useLayoutEffect(() => {
    const target = focusAfter.current;
    focusAfter.current = undefined;
    if (target === "request") requestField.current?.focus();
    else if (target === "opener" && (document.activeElement === document.body || document.activeElement === null)) newApp.current?.focus();
  }, [creating, draft]);
  // A Thread without a known title is named by its id, which is machine text.
  const boundNote = (thread: string) => {
    const title = displayThreadTitle(t, shown.get(thread)?.summary);
    return title !== undefined ? t("apps.bound", { title }) : <Rich text={t("apps.bound", { title: `\`${thread.slice(0, 8)}\`` })} />;
  };
  const submission = model.appRequestState.value;
  const launch = apps.launch.value;
  // A lost connection is the status bar's fact: only a read that failed while connected is reported over retained apps (#603).
  const listState = subjectState({ loaded: list.loaded, firstLoading: false, error: list.error, readiness: list.unavailable ? "unavailable" : "ready" });
  const failed = listState === "stale" || listState === "failed";
  const retry = () => void apps.refresh();
  const retryControl = control(pageBlock(list.readBlock, t("common.loadingRows")), connectionStatus);
  const templates = APP_TEMPLATES.map((x) => ({ id: x.id, title: x.title[model.lang.value], draft: x.draft[model.lang.value] }));
  return (
    <div class="apps-list">
      <div class={phoneOpener ? "head secnav-toolbar" : "head"}>
        {phoneOpener}<h2>{t("view.apps")}</h2>
        <div class="app-list-actions">{list.thread !== undefined && !failed ? <IconButton glyph="action.refresh" label={t("common.refresh")} {...retryControl} onClick={retry} /> : null}<Button variant="primary" buttonRef={newApp} state={creating ? UNAVAILABLE : undefined} onClick={event => open("", event.currentTarget)}>{t("apps.new")}</Button></div>
      </div>
      {creating ? <AppRequest key={draft} cancelLabel={t("apps.cancelRequest")} onCancel={cancel} requestRef={requestField} title={t("apps.createTitle")} requestLabel={t("apps.request")} cwdLabel={t("apps.cwd")} reviewLabel={t("apps.preview")} previewLabel={t("apps.previewLabel")} sendLabel={t("apps.createSend")} prompt={t("apps.prompt")} control={control(blocked(submission === "sending" ? ACTION_PENDING : model.connection.value !== "connected" ? LOST_CONNECTION : submission === "unconfirmed" ? "activity.actionUnconfirmed" : undefined, t), connectionStatus)} requestReason={t("apps.enterRequest")} folderReason={t("apps.chooseFolder")} formatAccepted={thread => t("apps.createAccepted", { thread })} folderField={(cwd, onChange) => <AppFolderField model={model} cwd={cwd} onChange={onChange} />} defaultCwd={model.selectedRow.value?.summary.cwd ?? ""} templates={templates} templatesLabel={t("apps.templates")} initialDraft={draft} onSend={(text, cwd) => model.createAppRequest(text, cwd)} /> : null}
      {failed ? <Notice tone="bad" actions={<Button variant="retry" {...retryControl} onClick={retry}>{t("action.retry")}</Button>}>
        {t(listState === "stale" ? "section.namedStale" : "section.namedFailure", { subject: t("view.apps") })}</Notice> : null}
      {list.loading && !list.loaded && !list.error ? <LoadingRows label={t("common.loading")} /> : null}
      {!creating && panelPageState(list, false) === "empty" ? <><EmptyState role="empty.apps" title={t("apps.empty")} body={t("apps.emptyBody")} /><div>{t("apps.templates")}<div class="app-templates">{templates.map((item) => <Button key={item.id} variant="ghost" onClick={event => open(item.draft, event.currentTarget)}>{item.title}</Button>)}</div></div></> : null}
      {cards.length > 0 ? (
        <div class="grid">
          {cards.map((a) => (
            <AppCard key={a.name}
              title={a.title}
              name={a.name}
              // Shown is not proven: a card opens only a row the current instance has confirmed (Studio #679).
              disabled={!list.confirmed || launch?.name === a.name && (launch.opening || launch.reading && !launch.spec)}
              href={formatRoute({ view: "apps", appName: a.name })}
              onActivate={opener => onCard(a.name, opener)}
              note={list.thread === undefined
                ? (a.threadTitle === undefined ? null : t("apps.bound", { title: a.threadTitle }))
                : a.thread ? boundNote(a.thread) : t("apps.unbound")}
             />
          ))}
        </div>
      ) : null}
      {list.next !== undefined ? <Button variant="list-action" {...control(pageBlock(list.moreBlock, t("common.loadingRows")), connectionStatus)} onClick={() => void apps.more()}>{t("apps.more")}</Button> : null}
    </div>
  );
}

/**
 * Stays mounted once anything is open, so apps keep running in any view. Only messages from an app's own
 * frame count; their text is shown as text. This is also the relay for the app API. `covered`: the sign-in screen
 * has the view, so the Apps are hidden as they are in any other view.
 */
export function AppsHost({ context, covered }: { context: DesignContext; covered?: boolean }) {
  const model = context.model;
  const t = model.t.value;
  const apps = model.apps;
  const route = model.route.value;
  const tabs = apps.tabs.value;
  const builtin = context.prefs.value.theme;
  const fallback = useMemo(() => ({theme: builtin}), [builtin]);
  const theme = context.customThemes?.frameTheme?.value ?? fallback;
  const opener = useRef<HTMLAnchorElement>(null);
  const library = useRef<HTMLDivElement>(null);
  const showing = !covered && route.view === "apps";
  const current = showing ? route.appName : undefined;
  const query = showing ? route.appQuery : undefined;

  const frames = useAppFrameRelay(model, theme);

  if (!showing && tabs.length === 0) return null;
  const open = tabs.find((x) => x.name === current && x.query === (query ?? ""));
  const showLibrary = current === undefined || !open;
  const sections: SectionNavItem[] = [{ key: "all", href: formatRoute({ view: "apps" }), role: "nav.apps", label: t("apps.all"), current: showLibrary }, ...tabs.map(tab => {
    const selected = tab === open;
    const title = appTabName(tab);
    return {
      key: String(tab.id), role: "nav.apps" as const, label: title, current: selected,
      href: formatRoute({ view: "apps", appName: tab.name, appQuery: tab.query }),
      status: tab.errors.length ? t("apps.errors", { n: tab.errors.length }) : undefined,
      close: { label: t("apps.close", { name: title }), run: () => {
        apps.close(tab.name, tab.query);
        if (selected) model.navigate({ view: "apps" });
      } },
    };
  })];
  return (
    <div class={showing ? "apps-host" : "apps-host off"}>
      <div class="subview apps-section-layout">
      <SectionNav view="apps" title={t("view.apps")} items={sections} active={showing}
        errorLabel={sections.some(item => item.status) ? t("apps.openErrors") : undefined}>
        {({ sidebar, phoneOpener }) => <>{sidebar}<PhoneSectionOpener.Provider value={phoneOpener}>
      <div class="apps-section-content">
      {open?.launchRefusal ? <Notice tone="bad">{open.launchRefusal.message}</Notice> : null}
      {open ? <AppTabToolbar key={open.id} model={model} tab={open} /> : null}
      {open ? <Alerts model={model} tab={open} /> : null}
      {route.appRouteInvalid && <Notice tone="bad">{t("apps.linkInvalid")}</Notice>}
      {showLibrary ? <div ref={library}><AppList context={context} onCard={(name, target) => {
        if (!apps.admits(name)) return;
        opener.current = target;
        model.navigate({ view: "apps", appName: name });
      }} /></div> : null}
      {showing && <AppLaunch model={model} returnFocus={() => opener.current?.isConnected ? opener.current : library.current?.querySelector<HTMLAnchorElement>("a") ?? null}
        folderField={(label, cwd, onChange, error) => <AppFolderField model={model} cwd={cwd} label={label} error={error} onChange={onChange} />} />}
      {tabs.map((tab) => (
        <AppFrame
          key={`${tab.id}:${tab.url}`}
          title={tab.title}
          url={tab.url}
          hidden={tab.name !== current || tab.query !== (query ?? "")}
          frameRef={(el) => {
            if (el) frames.current.set(appTabKey(tab.name, tab.query), el);
            else frames.current.delete(appTabKey(tab.name, tab.query));
          }}
        />
      ))}
      </div>
        </PhoneSectionOpener.Provider></>}
      </SectionNav>
      </div>
    </div>
  );
}

import { displayThreadTitle } from "../../../ui-core/src/threads";
import { subjectState } from "./panel-read";
import { AppLaunch } from "./AppLaunch";
import { CorePathPicker, type PathPickerModel } from "./CorePathPicker";
import { Rich } from "../system/InlineText";
import { useThreadRows } from "./thread-rows";
import { useContext, useLayoutEffect, useRef, useState } from "preact/hooks";
import { APP_TEMPLATES, formatRoute, type DesignContext } from "../../../ui-core/src";
import { appDocument } from "../../../ui-core/src/arrangement";
import { AppCard } from "../system/components/AppCard";
import { ACTION_PENDING, ConnectionStatus, LOST_CONNECTION, UNAVAILABLE, blocked, control, pageBlock, running } from "../system/connection-status";
import { AppRequest } from "../system/components/AppRequest";
import { Button, IconButton } from "../system/components/Button";
import { Field } from "../system/components/Field";
import { EmptyState } from "../system/components/EmptyState";
import { LoadingRows } from "../system/components/LoadingRows";
import { Notice } from "../system/components/Notice";
import { pathBrowseOwner, pathBrowseUnavailable } from "../../../ui-core/src/owner-connection";
import { panelPageState } from "../../../ui-core/src/accepted-page";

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
      <div class="head">
        <h2>{t("view.apps")}</h2>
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
              href={formatRoute({ view: "conversation", appName: a.name })}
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

/** The list of all Apps. An App's sheet shows over the page or the pane that asked for it. `covered`: the sign-in screen has the view. */
export function AppsHost({ context, covered }: { context: DesignContext; covered?: boolean }) {
  const model = context.model;
  const t = model.t.value;
  const apps = model.apps;
  const route = model.route.value;
  const opener = useRef<HTMLAnchorElement>(null);
  const library = useRef<HTMLDivElement>(null);
  if (covered) return null;
  const asked = route.view === "conversation" && route.appName !== undefined ? appDocument(route.appName, route.appQuery) : undefined;
  // Kept while hidden, so a New App draft outlives a visit to an App.
  return <>
    <div class={route.view === "apps" ? "apps-host" : "apps-host off"} ref={library}>
      {route.appRouteInvalid && <Notice tone="bad">{t("apps.linkInvalid")}</Notice>}
      <AppList context={context} onCard={(name, target) => {
        if (!apps.admits(name)) return;
        opener.current = target;
        // No tab before the answer: the card asks in place, and the accepted App goes where the press was made.
        const placement = model.captureAppPlacement();
        apps.showLaunch(name, undefined, false, placement.place, placement.holds);
      }} />
    </div>
    <AppLaunch model={model} onClose={() => asked ? model.closeDocument(asked) : apps.leaveLaunch()}
      returnFocus={() => opener.current?.isConnected ? opener.current : library.current?.querySelector<HTMLAnchorElement>("a") ?? null}
      folderField={(label, cwd, onChange, error) => <AppFolderField model={model} cwd={cwd} label={label} error={error} onChange={onChange} />} />
  </>;
}

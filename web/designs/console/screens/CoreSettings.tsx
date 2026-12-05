import { batch, useSignal } from "@preact/signals";
import type { Ref } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { coreWorkKey } from "../../../data/src/store";
import type { StartupStage, WorkItem } from "../../../data/src/protocol";
import { formatRoute, type AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { GuideCopy } from "../system/components/GuideCopy";
import { Icon } from "../system/components/Icon";
import { KeyValue } from "../system/components/KeyValue";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { Section } from "../system/components/Section";
import { StatusMark } from "../system/components/StatusMark";
import { visibleFocusTarget } from "../system/focus";
import { WorkSheet } from "../system/components/WorkSheet";

import { coreWorkState, transitionCoreSettings, type CoreSettingsEvent, type CoreSettingsIntent, type CoreSettingsState } from "./core-settings-state";
import { protocolRefusalText } from "./StartupTroubleshooting";

const coreHref = formatRoute({ view: "settings", section: "core" });
const knownStages = new Set<StartupStage>(["database", "database_pragmas", "database_migration", "database_validate", "database_foreign_keys", "database_quick_check"]);

export function coreState(model: Pick<CoreSettingsInput, "t" | "data">) {
  const t = model.t.value;
  const owner = model.data.owner.value;
  const lifecycle = model.data.launcher.value;
  const stage = model.data.startupStage.value;
  const instance = owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined;
  const managed = !!instance && lifecycle?.phase === "running" && lifecycle.instance_id === instance;
  const phase = lifecycle?.phase === "starting" || lifecycle?.phase === "stopping" ? lifecycle.phase
    : owner.state === "connected" ? "running" : owner.state === "unknown" ? "connecting"
    : lifecycle?.phase === "failed" ? "failed" : stage && !lifecycle ? "starting" : "stopped";
  const label = t(`core.${phase}`);
  const stageLabel = phase === "starting" && stage ? `${t(stage === "database_migration" ? "core.migrating" : knownStages.has(stage) ? "core.checking" : "core.stage")} (${stage})` : undefined;
  return { owner, phase, instance, managed, lifecycle, label, stageLabel };
}

export function CoreStatusLink({ model }: { model: AppModel }) {
  const { label, phase, stageLabel } = coreState(model);
  const t = model.t.value;
  return <a class="nav-link" href={coreHref}><StatusMark feedback status={phase === "running" ? "completed" : phase === "failed" || phase === "stopped" ? "recovery" : "waiting"} label={label} />{stageLabel ? `: ${stageLabel}` : ""}{model.config.pendingRestart.value.length ? ` · ${t("core.pendingShort")}` : ""}</a>;
}

export function CoreBanner({ model }: { model: AppModel }) {
  const { phase, label, stageLabel } = coreState(model);
  if (!model.data.coreManagement.value || phase === "running" || phase === "connecting") return null;
  return <Notice banner tone={phase === "failed" ? "bad" : "wait"} actions={<a class="nav-link" href={coreHref}>{model.t.value("core.open")}</a>}>{label}{stageLabel ? `: ${stageLabel}` : ""}</Notice>;
}

type CoreSettingsInput = Pick<AppModel, "t" | "lang" | "coreShutdownRefusal" | "coreActivityThread" | "navigate">
  & { config: Pick<AppModel["config"], "pendingRestart">;
      data: Pick<AppModel["data"], "owner" | "launcher" | "startupStage" | "coreManagement" | "desktop" | "coreWork" | "dataDir" | "watchCoreStatus">
      & { link: Pick<AppModel["data"]["link"], "launcherAction"> }; ops: Pick<AppModel["ops"], "ownerShutdown"> };

function coreSettingsFacts(model: CoreSettingsInput) {
  const { owner, instance, managed, lifecycle, phase, label, stageLabel } = coreState(model);
  const allowed = model.data.coreManagement.value;
  const desktop = model.data.desktop.value;
  const { snapshot, error } = model.data.coreWork.value;
  const current = snapshot?.instance === instance ? snapshot : undefined;
  const ownerState = model.data.owner.value.state;
  const canStart = allowed && (ownerState === "unreachable" || ownerState === "protocol_refused") && !!lifecycle && ["stopped", "exited", "failed", "external"].includes(lifecycle.phase);
  const canStop = allowed && (phase === "starting" ? lifecycle?.phase === "starting" && !instance : phase === "running" && !!instance && (!lifecycle || managed || ["external", "exited", "stopped", "failed"].includes(lifecycle.phase)));
  return { owner, instance, managed, lifecycle, label, stageLabel, allowed, desktop, current, error, canStart, canStop, starting: phase === "starting" };
}

export function CoreSettings({ model }: { model: CoreSettingsInput }) {
  const state = useSignal<Omit<CoreSettingsState, "refusal">>({ sequence: 0 });
  const heading = useRef<HTMLHeadingElement>(null);
  const exitOpener = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const handle = model.data.watchCoreStatus();
    return () => handle.close();
  }, [model]);
  function advance(event: CoreSettingsEvent) {
    const previous = state.peek();
    const { refusal, ...next } = transitionCoreSettings({ ...previous, refusal: model.coreShutdownRefusal.peek() }, coreSettingsFacts(model), event);
    batch(() => {
      model.coreShutdownRefusal.value = refusal;
      state.value = next;
    });
    const request = next.request?.id !== previous.request?.id && next.request
      || next.shutdown?.id !== previous.shutdown?.id && next.shutdown;
    if (!request) return;
    const { command } = request;
    if (command.action === "shutdown") {
      void model.ops.ownerShutdown(command.instance).then(result => advance({ type: "shutdownResult", request, result }));
    } else {
      const sent = "instance" in command ? model.data.link.launcherAction(command.action, command.instance) : model.data.link.launcherAction(command.action);
      advance({ type: "sent", request, sent });
    }
  }
  return <CoreSettingsView view={{ state: { ...state.value, refusal: model.coreShutdownRefusal.value }, facts: coreSettingsFacts(model), t: model.t.value, lang: model.lang.value,
    pending: model.config.pendingRestart.value, dataDir: model.data.dataDir.value }}
    heading={heading} exitOpener={exitOpener} opener={opener} returnExitFocus={() => exitOpener.current}
    returnRestartFocus={() => visibleFocusTarget(opener.current) ?? heading.current} onIntent={advance} onWork={row => {
      if (row.kind === "shell") model.coreActivityThread.value = row.thread_id;
      model.navigate({ view: "conversation", threadId: row.thread_id });
    }} />;
}

export function CoreSettingsView({ view, heading, exitOpener, opener, returnExitFocus, returnRestartFocus, onIntent, onWork }: {
  view: { state: CoreSettingsState; facts: ReturnType<typeof coreSettingsFacts>; t: AppModel["t"]["value"]; lang: string; pending: readonly string[]; dataDir?: string | null };
  heading?: Ref<HTMLHeadingElement>; exitOpener?: Ref<HTMLButtonElement>; opener?: Ref<HTMLButtonElement>;
  returnExitFocus(): HTMLElement | null; returnRestartFocus(): HTMLElement | null;
  onIntent(intent: CoreSettingsIntent): void; onWork(row: WorkItem): void;
}) {
  const { state, facts, t, lang, pending, dataDir } = view;
  const { instance, managed, lifecycle, label, stageLabel, allowed, desktop, current, error, canStart, canStop } = facts;
  const { confirmExit, restartStamp } = state;
  const feedback = state.feedback && ("key" in state.feedback ? t(state.feedback.key) : state.feedback.owner === facts.owner ? state.feedback.message : undefined);
  const rows = current?.rows ?? [];
  const workState = coreWorkState(facts, state);
  const { busy, available, refused } = workState;
  const pageBlock = workState.pageBlock && t(workState.pageBlock);
  const confirmationBlock = workState.confirmationBlock && t(workState.confirmationBlock);
  const showWorkStatus = !managed || busy || available;
  const buttons = <>{canStart ? <Button variant="primary" onClick={() => onIntent({ type: "start" })}><Icon role="core.start" size="small" /><span data-icon-label="">{t("core.start")}</span></Button> : null}
    {managed ? <Button variant="primary" disabled={!!pageBlock} disabledReason={pageBlock ?? ""} buttonRef={opener} onClick={() => onIntent({ type: "restart" })}><Icon role="action.retry" size="small" /><span data-icon-label="">{t("launcher.restart")}</span></Button> : null}
    {canStop && !refused ? <Button variant="warn" disabled={busy} disabledReason={t("core.actionPending")} onClick={() => onIntent({ type: "stop" })}>{t("core.stop")}</Button> : null}
    {desktop ? <Button buttonRef={exitOpener} onClick={() => onIntent({ type: "askExit" })}>{t("launcher.exit")}</Button> : null}</>;
  const work = (items: readonly WorkItem[], links: boolean) => <ul class="steps-list">{items.map(row => {
    const href = formatRoute({ view: "conversation", threadId: row.thread_id });
    const text = `${row.thread_title || row.thread_id} · ${t(row.kind === "shell" ? "core.shell" : "core.run")}`;
    return <li key={coreWorkKey(row)}>{links ? <a class="nav-link" href={href} onClick={event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      onWork(row);
    }}>{text}</a> : text}</li>;
  })}</ul>;
  const command = dataDir ? `shellboy serve --data-dir '${dataDir.replaceAll("'", "'\\''")}'` : undefined;

  return <>
    <PageHeader title={t("set.section.core")} description={t("set.sub.core")} actions={buttons} />
    <Section headingRef={heading} title={label} sub={stageLabel}>
      {instance ? <KeyValue rows={[{ key: t("core.instance"), value: instance, mono: true }, { key: t("core.source"), value: t(managed ? "core.managed" : "core.external") }, ...(managed && lifecycle?.ready_at_ms ? [{ key: t("core.readyAt"), value: new Date(lifecycle.ready_at_ms).toLocaleString(lang) }] : [])]} /> : null}
      {lifecycle?.failure ? <Notice tone="bad">{lifecycle.failure.kind === "protocol_mismatch" ? protocolRefusalText(lifecycle.failure.message, t) : lifecycle.failure.message}</Notice> : lifecycle?.restarted_after ? <Notice tone="wait">{t("core.restarted", { reason: lifecycle.restarted_after })}</Notice> : null}
      {refused ? <Notice tone="wait" title={t("core.refused")}>{refused.message}</Notice> : null}
      {feedback ? <Notice tone="bad">{feedback}</Notice> : null}
      <div>{t("core.rule")}</div>
      {allowed && !managed && (!lifecycle || lifecycle.phase === "external" || !!instance) && command ? <GuideCopy title={t("core.manualStart")} line={command} note={t("core.external")} copy={t("code.copy")} copied={t("code.copied")} failed={t("guide.copyFailed")} /> : null}
    </Section>
    {pending.length ? <Section title={t("core.pendingShort")} sub={t("core.pendingScope")}><ul class="steps-list">{pending.map(field => <li key={field}><code>{field}</code></li>)}</ul>{!managed ? <div>{t("setup.restartExternal")}</div> : null}</Section> : null}
    {allowed && instance ? <Section title={t("core.work")}>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      {rows.length ? work(rows, true) : current?.complete ? <div>{t("core.empty")}</div> : null}
      {!error && showWorkStatus && (!current || !current.complete) ? <div>{t(current ? "core.partial" : "core.reading")}</div> : null}
    </Section> : null}
    {desktop && confirmExit ? <WorkSheet open role="alertdialog" dismissOnOutside={false} title={t("launcher.exit")} close={{ label: t("core.cancel"), placement: "footer", focus: "initial" }} onClose={() => onIntent({ type: "cancelExit" })} getReturnFocusTarget={returnExitFocus} footerActions={<Button variant="warn" onClick={() => onIntent({ type: "exit" })}>{t("launcher.exit")}</Button>}>
      <p>{t("launcher.exitScope")}</p>
    </WorkSheet> : null}
    {restartStamp ? <WorkSheet open role="alertdialog" dismissOnOutside={false} title={t("launcher.restart")} close={{ label: t("core.cancel"), focus: "initial" }} onClose={() => onIntent({ type: "cancelRestart" })} committedReturn getReturnFocusTarget={returnRestartFocus}>
      <div>{t("core.interrupted")}</div><div>{t("core.rule")}</div>{work(current?.rows ?? [], false)}
      {current && !current.complete ? <div>{t("core.partial")}</div> : null}
      <Button variant="primary" disabled={!!confirmationBlock} disabledReason={confirmationBlock ?? ""} onClick={() => onIntent({ type: "confirmRestart" })}>{t("launcher.restart")}</Button>
    </WorkSheet> : null}
  </>;
}

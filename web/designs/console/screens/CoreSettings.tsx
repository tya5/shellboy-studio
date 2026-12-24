import { batch, useSignal } from "@preact/signals";
import type { Ref } from "preact";
import { useContext, useEffect, useRef } from "preact/hooks";
import { coreWorkKey } from "../../../data/src/store";
import type { WorkItem } from "../../../data/src/protocol";
import { formatRoute, type AppModel } from "../../../ui-core/src";
import { SUBJECT_READY, subjectState } from "../../../ui-core/src/accepted-page";
import { Button } from "../system/components/Button";
import { GuideCopy } from "../system/components/GuideCopy";
import { Icon } from "../system/components/Icon";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { Section } from "../system/section/Section";
import type { ListRowSpec, PropertyRowSpec } from "../system/section/spec";
import { StatusMark } from "../system/components/StatusMark";
import { visibleFocusTarget } from "../system/focus";
import { WorkSheet } from "../system/components/WorkSheet";

import { coreWorkState, transitionCoreSettings, type CoreSettingsEvent, type CoreSettingsIntent, type CoreSettingsState } from "./core-settings-state";
import { protocolRefusalText } from "./StartupTroubleshooting";
import { AppQuit } from "./AppConnection";
import { isDatabaseStage, type QuitView } from "./app-connection-state";

const coreHref = formatRoute({ view: "settings", section: "core" });

export function coreState(model: { t: CoreSettingsInput["t"]; data: Pick<CoreSettingsInput["data"], "owner" | "launcher" | "startupStage" | "connection"> }) {
  const t = model.t.value;
  const owner = model.data.owner.value;
  const link = model.data.connection.value;
  // Connecting only while Link really attempts a connection, never from an unknown owner alone (#528).
  const connecting = link === "connecting" || link === "open" && owner.state === "unknown";
  const lifecycle = model.data.launcher.value;
  const stage = model.data.startupStage.value;
  const instance = owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined;
  const managed = !!instance && lifecycle?.phase === "running" && lifecycle.instance_id === instance;
  const phase = lifecycle?.phase === "starting" || lifecycle?.phase === "stopping" ? lifecycle.phase
    : owner.state === "connected" ? "running" : connecting ? "connecting"
    : lifecycle?.phase === "failed" ? "failed" : stage && !lifecycle ? "starting" : "stopped";
  const label = t(`core.${phase}`);
  const stageLabel = phase === "starting" && stage ? `${t(stage === "database_migration" ? "core.migrating" : isDatabaseStage(stage) ? "core.checking" : "core.stage")} (${stage})` : undefined;
  return { owner, phase, instance, managed, lifecycle, label, stageLabel };
}

export function CoreStatusLink({ model }: { model: AppModel }) {
  const { label, phase, stageLabel } = coreState(model);
  const t = model.t.value;
  return <a class="nav-link" href={coreHref}><StatusMark feedback status={phase === "running" ? "completed" : phase === "failed" || phase === "stopped" ? "recovery" : "waiting"} label={label} />{stageLabel ? `: ${stageLabel}` : ""}{model.config.pendingRestart.value.length ? <span> ({t("core.pendingShort")})</span> : null}</a>;
}

type CoreSettingsInput = Pick<AppModel, "t" | "lang" | "coreShutdownRefusal" | "coreActivityThread" | "navigate">
  & { config: Pick<AppModel["config"], "pendingRestart">;
      data: Pick<AppModel["data"], "owner" | "launcher" | "startupStage" | "connection" | "coreManagement" | "desktop" | "coreWork" | "dataDir" | "watchCoreStatus">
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
  const appQuit = useContext(AppQuit);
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
    pending: model.config.pendingRestart.value, dataDir: model.data.dataDir.value, quit: appQuit?.view }}
    heading={heading} exitOpener={exitOpener} opener={opener} returnExitFocus={() => exitOpener.current}
    returnRestartFocus={() => visibleFocusTarget(opener.current) ?? heading.current} onIntent={intent => {
      const confirmed = intent.type === "exit" && !!state.peek().confirmExit;
      advance(intent);
      if (confirmed) appQuit?.quit();
    }} onWork={row => {
      if (row.kind === "shell") model.coreActivityThread.value = row.thread_id;
      model.navigate({ view: "conversation", threadId: row.thread_id });
    }} />;
}

export function CoreSettingsView({ view, heading, exitOpener, opener, returnExitFocus, returnRestartFocus, onIntent, onWork }: {
  view: { state: CoreSettingsState; facts: ReturnType<typeof coreSettingsFacts>; t: AppModel["t"]["value"]; lang: string; pending: readonly string[]; dataDir?: string | null; quit?: QuitView };
  heading?: Ref<HTMLHeadingElement>; exitOpener?: Ref<HTMLButtonElement>; opener?: Ref<HTMLButtonElement>;
  returnExitFocus(): HTMLElement | null; returnRestartFocus(): HTMLElement | null;
  onIntent(intent: CoreSettingsIntent): void; onWork(row: WorkItem): void;
}) {
  const { state, facts, t, lang, pending, dataDir, quit } = view;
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
    {managed ? <Button variant="primary" disabled={!!pageBlock} reasonSlot disabledReason={pageBlock ?? ""} buttonRef={opener} onClick={() => onIntent({ type: "restart" })}><Icon role="action.retry" size="small" /><span data-icon-label="">{t("launcher.restart")}</span></Button> : null}
    {canStop && !refused ? <Button variant="warn" disabled={busy} reasonSlot disabledReason={t("core.actionPending")} onClick={() => onIntent({ type: "stop" })}>{t("core.stop")}</Button> : null}
    {desktop && quit ? <Button buttonRef={exitOpener} disabled={quit.quitting} onClick={() => onIntent({ type: "askExit" })}>{t("launcher.exit")}</Button> : null}</>;
  const workRows = (items: readonly WorkItem[], links: boolean): ListRowSpec[] => items.map(row => ({
    family: "list", id: coreWorkKey(row), title: row.thread_title || row.thread_id,
    mark: { kind: "icon", icon: row.kind === "shell" ? "work.execution" : "core.start" },
    line2: { left: { kind: "scope", name: t(row.kind === "shell" ? "core.shell" : "core.run") } },
    target: links ? { kind: "link", href: formatRoute({ view: "conversation", threadId: row.thread_id }), navigate: () => onWork(row) } : { kind: "none" },
  }));
  const properties: PropertyRowSpec[] = [];
  if (stageLabel) properties.push({ family: "property", id: "stage", label: t("core.stage"), value: { kind: "scope", name: stageLabel } });
  if (instance) {
    properties.push({ family: "property", id: "instance", label: t("core.instance"), value: { kind: "command", command: instance } },
      { family: "property", id: "owner", label: t("core.source"), value: { kind: "scope", name: t(managed ? "core.managed" : "core.external") } });
    if (managed && lifecycle?.ready_at_ms) properties.push({ family: "property", id: "ready", label: t("core.readyAt"), value: { kind: "time", iso: new Date(lifecycle.ready_at_ms).toISOString() } });
  }
  const command = dataDir ? `shellboy serve --data-dir '${dataDir.replaceAll("'", "'\\''")}'` : undefined;

  return <>
    <PageHeader title={t("set.section.core")} description={t("set.sub.core")} actions={buttons} />
    <Section t={t} language={lang} subject="core-status" spec={{ title: label, headingRef: heading, state: SUBJECT_READY, rows: properties }} />
      {lifecycle?.failure ? <Notice tone="bad">{lifecycle.failure.kind === "protocol_mismatch" ? protocolRefusalText(lifecycle.failure.message, t) : lifecycle.failure.message}</Notice> : lifecycle?.restarted_after ? <Notice tone="wait">{t("core.restarted", { reason: lifecycle.restarted_after })}</Notice> : null}
      {refused ? <Notice tone="wait" title={t("core.refused")}>{refused.message}</Notice> : null}
      {feedback ? <Notice tone="bad">{feedback}</Notice> : null}
      {quit?.problem ? <Notice tone="bad">{"key" in quit.problem ? t(quit.problem.key) : quit.problem.reason}</Notice> : null}
      <div>{t("core.rule")}</div>
      {/* Only the launcher's own word says a Core was started outside Studio; an absent launcher fact is unknown (Studio issue 603). */}
      {allowed && !managed && (lifecycle?.phase === "external" || !!instance && !!lifecycle && ["stopped", "exited", "failed"].includes(lifecycle.phase)) && command ? <GuideCopy title={t("core.manualStart")} line={command} note={t("core.external")} copy={t("code.copy")} copied={t("code.copied")} failed={t("guide.copyFailed")} /> : null}
    {pending.length > 0 && <>
      <Section t={t} subject="core-status" spec={{ title: t("core.pendingShort"), state: SUBJECT_READY, rows:
        pending.map((field): ListRowSpec => ({ family: "list", id: field, title: field, mark: { kind: "icon", icon: "action.retry" }, target: { kind: "none" } })),
      }} />
      <div>{t("core.pendingScope")}</div>
      {!managed && <div>{t("setup.restartExternal")}</div>}
    </>}
    {allowed && instance && (rows.length || current?.complete || error || showWorkStatus) ? <>
      {error && <Notice tone="bad">{error}</Notice>}
      <Section t={t} subject="core-work" spec={{ title: t("core.work"), rows: workRows(rows, true),
        state: subjectState({ loaded: rows.length > 0, firstLoading: !current?.complete && !error, error: error || undefined,
          emptyAllowed: !rows.length, readiness: "ready" }),
      }} />
      {!error && current && !current.complete && showWorkStatus && <p role="status">{t("core.partial")}</p>}
    </> : null}
    {desktop && quit && confirmExit ? <WorkSheet open role="alertdialog" dismissOnOutside={false} title={t("launcher.exit")} close={{ label: t("core.cancel"), placement: "footer", focus: "initial" }} onClose={() => onIntent({ type: "cancelExit" })} getReturnFocusTarget={returnExitFocus} footerActions={<Button variant="warn" onClick={() => onIntent({ type: "exit" })}>{t("launcher.exit")}</Button>}>
      <p>{t("launcher.exitScope")}</p>
    </WorkSheet> : null}
    {restartStamp ? <WorkSheet open role="alertdialog" dismissOnOutside={false} title={t("launcher.restart")} close={{ label: t("core.cancel"), focus: "initial" }} onClose={() => onIntent({ type: "cancelRestart" })} committedReturn getReturnFocusTarget={returnRestartFocus}>
      <div>{t("core.interrupted")}</div><div>{t("core.rule")}</div>{current?.rows.length ? <Section t={t} subject="core-work" spec={{ title: t("core.work"), rows: workRows(current.rows, false), state: SUBJECT_READY }} /> : null}
      {current && !current.complete ? <div>{t("core.partial")}</div> : null}
      <Button variant="primary" disabled={!!confirmationBlock} reasonSlot disabledReason={confirmationBlock ?? ""} onClick={() => onIntent({ type: "confirmRestart" })}>{t("launcher.restart")}</Button>
    </WorkSheet> : null}
  </>;
}

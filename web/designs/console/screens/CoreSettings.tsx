import { refusalWords } from "../../../ui-core/src/refusal-words";
import { batch, useSignal } from "@preact/signals";
import type { Ref } from "preact";
import { useContext, useEffect, useRef } from "preact/hooks";
import { coreWorkKey } from "../../../data/src/store";
import type { WorkItem } from "../../../data/src/protocol";
import { formatRoute, settingWords, type AppModel } from "../../../ui-core/src";
import { SUBJECT_READY } from "../../../ui-core/src/accepted-page";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { Section } from "../system/section/Section";
import type { CardAction, CardActions, ListRowSpec, PropertyRowSpec } from "../system/section/spec";
import { StatusMark } from "../system/components/StatusMark";
import { visibleFocusTarget } from "../system/focus";
import { SheetParts, WorkSheet } from "../system/components/WorkSheet";

import { coreWorkState, transitionCoreSettings, type CoreSettingsEvent, type CoreSettingsIntent, type CoreSettingsState } from "./core-settings-state";
import { sectionRetry } from "./panel-read";
import { protocolRefusalText } from "../../../ui-core/src/refusal-words";
import { isDatabaseStage } from "./app-connection-state";
import { ownerScope, scopeInfo, coreOwnerFacts, type OwnerSource, type ScreenData } from "../../../ui-core/src/owner-connection";
import { coreWorkView } from "../../../ui-core/src/core-work";
import { blocked, ConnectionStatus, control, type Block } from "../system/connection-status";

const coreHref = formatRoute({ view: "settings", section: "core" });

export function coreState(model: { t: CoreSettingsInput["t"]; data: OwnerSource & Pick<ScreenData, "launcher" | "startupStage"> }) {
  const t = model.t.value;
  const owner = ownerScope(model.data);
  // Connecting only while Link really attempts a connection, never from an unknown owner alone (#528).
  const core = coreOwnerFacts(model.data);
  const lifecycle = model.data.launcher.value;
  const stage = model.data.startupStage.value;
  const info = scopeInfo(owner);
  const instance = info?.instance_id ?? undefined;
  const managed = !!instance && lifecycle?.phase === "running" && lifecycle.instance_id === instance;
  const phase = lifecycle?.phase === "starting" || lifecycle?.phase === "stopping" ? lifecycle.phase
    : core.running ? "running" : core.connecting ? "connecting"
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
      data: OwnerSource & Pick<ScreenData, "launcher" | "startupStage" | "coreManagement" | "desktop" | "coreWork" | "runningCore" | "dataDir" | "watchCoreStatus" | "refreshCoreWork" | "shutdownCore">
        & { bridge: Pick<ScreenData["bridge"], "launcherAction"> } };

function coreSettingsFacts(model: CoreSettingsInput) {
  const { owner, instance, managed, lifecycle, phase, label, stageLabel } = coreState(model);
  const allowed = model.data.coreManagement.value;
  const desktop = model.data.desktop.value;
  const read = model.data.coreWork.value, work = read.snapshot;
  const running = model.data.runningCore.value;
  // What the page shows of Core stays over a lost connection; what may run now is the live facts' (Studio issue 674).
  const shown = !instance || running?.instance_id === instance ? running : { instance_id: instance };
  const canStart = allowed && coreOwnerFacts(model.data).absent && !!lifecycle && ["stopped", "exited", "failed", "external"].includes(lifecycle.phase);
  const canStop = allowed && (phase === "starting" ? lifecycle?.phase === "starting" && !instance : phase === "running" && !!instance && (lifecycle ? managed || ["external", "exited", "stopped", "failed"].includes(lifecycle.phase) : !shown?.managed));
  const changing = lifecycle?.phase === "starting" || lifecycle?.phase === "stopping";
  const showStop = canStop || allowed && !!shown && !changing && !canStart, showRestart = !!shown?.managed && (!lifecycle || lifecycle.phase === "running");
  return { owner, instance, managed, lifecycle, label, stageLabel, allowed, desktop, shown, work, proof: read.proof && work?.instance === instance, failed: !!read.error, read, canStart, canStop, showStop, showRestart, starting: phase === "starting" };
}

export function CoreSettings({ model }: { model: CoreSettingsInput }) {
  const state = useSignal<Omit<CoreSettingsState, "refusal">>({ sequence: 0 });
  const heading = useRef<HTMLHeadingElement>(null);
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
      void model.data.shutdownCore(command.instance).then(result => advance({ type: "shutdownResult", request, result }));
    } else {
      const sent = "instance" in command ? model.data.bridge.launcherAction(command.action, command.instance) : model.data.bridge.launcherAction(command.action);
      advance({ type: "sent", request, sent });
    }
  }
  return <CoreSettingsView view={{ state: { ...state.value, refusal: model.coreShutdownRefusal.value }, facts: coreSettingsFacts(model), t: model.t.value, lang: model.lang.value,
    pending: model.config.pendingRestart.value, dataDir: model.data.dataDir.value }}
    heading={heading} onRetryWork={() => model.data.refreshCoreWork()} opener={opener}
    returnRestartFocus={() => visibleFocusTarget(opener.current) ?? heading.current} onIntent={advance} onWork={row => {
      if (row.kind === "shell") model.coreActivityThread.value = row.thread_id;
      model.navigate({ view: "conversation", threadId: row.thread_id });
    }} />;
}

export function CoreSettingsView({ view, heading, opener, returnRestartFocus, onIntent, onWork, onRetryWork }: {
  view: { state: CoreSettingsState; facts: ReturnType<typeof coreSettingsFacts>; t: AppModel["t"]["value"]; lang: string; pending: readonly string[]; dataDir?: string | null };
  heading?: Ref<HTMLHeadingElement>; opener?: Ref<HTMLButtonElement>;
  returnRestartFocus(): HTMLElement | null;
  onIntent(intent: CoreSettingsIntent): void; onWork(row: WorkItem): void; onRetryWork(): void;
}) {
  const { state, facts, t, lang, pending, dataDir } = view;
  const { shown, lifecycle, label, stageLabel, allowed, desktop, read, canStart, showStop, showRestart } = facts;
  const { restartStamp } = state;
  const feedback = state.feedback && ("key" in state.feedback ? t(state.feedback.key) : state.feedback.instance === shown?.instance_id ? refusalWords(t, "owner.shutdown", state.feedback.error) : undefined);
  const work = coreWorkView(read);
  const workState = coreWorkState(facts, state);
  const { refused } = workState;
  const connectionStatus = useContext(ConnectionStatus);
  // Reading the running work holds Restart without words; it is never a reason (Studio issue 624).
  const actionBlock = (block: typeof workState.restartBlock | typeof workState.confirmationBlock): Block | undefined =>
    block === "reading" ? { kind: "reading" } : blocked(block, t);
  const confirmRestart = control(actionBlock(workState.confirmationBlock), connectionStatus);
  const restart: CardAction = { label: t("launcher.restart"), block: actionBlock(workState.restartBlock), buttonRef: opener, run: () => onIntent({ type: "restart" }) };
  const stop: CardAction = { label: t("core.stop"), variant: "warn", block: actionBlock(workState.stopBlock), run: () => onIntent({ type: "stop" }) };
  const offerStop = showStop && !refused;
  const actions: CardActions | undefined = canStart
    ? { items: [{ label: t("core.start"), variant: "primary", icon: "core.start", run: () => onIntent({ type: "start" }) }] }
    : showRestart ? { items: offerStop ? [restart, stop] : [restart] } : offerStop ? { items: [stop] } : undefined;
  const workRows = (items: readonly WorkItem[]): ListRowSpec[] => items.map(row => ({
    family: "list", id: coreWorkKey(row), title: row.thread_title || row.thread_id,
    mark: { kind: "icon", icon: row.kind === "shell" ? "work.execution" : "core.start" },
    line2: { left: { kind: "scope", name: t(row.kind === "shell" ? "core.shell" : "core.run") } },
    target: { kind: "link", href: formatRoute({ view: "conversation", threadId: row.thread_id }), navigate: () => onWork(row) },
  }));
  const properties: PropertyRowSpec[] = [];
  if (stageLabel) properties.push({ family: "property", id: "stage", label: t("core.stage"), value: { kind: "scope", name: stageLabel } });
  if (shown) {
    properties.push({ family: "property", id: "instance", label: t("core.instance"), value: { kind: "command", command: shown.instance_id } },
      { family: "property", id: "owner", label: t("core.source"), value: { kind: "scope", name: t(shown.managed ? "core.managed" : "core.external") } });
    if (shown.managed?.ready_at_ms) properties.push({ family: "property", id: "ready", label: t("core.readyAt"), value: { kind: "time", iso: new Date(shown.managed.ready_at_ms).toISOString() } });
  }
  const restartedAfter = (lifecycle ?? shown?.managed)?.restarted_after;
  // Without a live launcher frame a desktop Studio cannot say that its Core has to be started by hand.
  const manual = allowed && !shown?.managed && (!desktop || lifecycle?.phase === "external" || !!shown);
  const command = dataDir ? `shellboy serve --data-dir '${dataDir.replaceAll("'", "'\\''")}'` : undefined;

  return <>
    <PageHeader title={t("set.section.core")} description={t("set.sub.core")} />
    <Section t={t} language={lang} subject="core-status" spec={{ title: label, headingRef: heading, state: SUBJECT_READY, rows: properties, actions }} />
      {lifecycle?.failure ? <Notice tone="bad">{lifecycle.failure.kind === "protocol_mismatch" ? protocolRefusalText(lifecycle.failure.message, t)
        : lifecycle.failure.kind === "exited_before_ready" ? `${t("desktop.failure.exited_before_ready")}; ${t("desktop.failure.status")}: ${lifecycle.failure.message}`
        : t(`desktop.failure.${lifecycle.failure.kind}`)}</Notice> : restartedAfter ? <Notice tone="wait">{t("core.restarted", { reason: restartedAfter })}</Notice> : null}
      {refused ? <Notice tone="wait" title={t("core.refused")}>{refusalWords(t, "owner.shutdown", refused.error)}</Notice> : null}
      {feedback ? <Notice tone="bad">{feedback}</Notice> : null}
      {manual && command ? <Section t={t} language={lang} subject="core-manual" spec={{ title: t("core.manualStart"), state: SUBJECT_READY, view: { kind: "copyable-command", command } }} /> : null}
    {pending.length > 0 && <>
      <Section t={t} subject="core-status" spec={{ title: t("core.pendingShort"), state: SUBJECT_READY, rows:
        // Each row is named with the settings page's words for the same setting, once per row of that page (Studio issue
        // 658); a key the settings page does not show keeps the name a settings import's preview gave it, its key.
        [...new Set(pending.map(field => settingWords(t, field) ?? field))].map((title): ListRowSpec => ({ family: "list", id: title, title, mark: { kind: "icon", icon: "status.waiting" }, target: { kind: "none" } })),
      }} />
      <div>{t("core.pendingScope")}</div>
      {!shown?.managed && <div>{t("setup.restartExternal")}</div>}
    </>}
    {allowed ? <>
      <Section t={t} subject="core-work" spec={{ title: t("core.work"), rows: workRows(work.rows), state: work.state,
        failureSubject: t("core.work"), retry: sectionRetry(onRetryWork, !read.readable, read.reading) }} />
      {work.partial && <p role="status">{t("core.partial")}</p>}
    </> : null}
    {restartStamp ? <WorkSheet t={t} open role="alertdialog" dismissOnOutside={false} title={t("launcher.restart")} close={{ placement: "compact-footer", focus: "initial", cancel: { label: t("core.cancel") } }}
      onClose={() => onIntent({ type: "cancelRestart" })} committedReturn getReturnFocusTarget={returnRestartFocus}
      confirmation={{ label: t("launcher.restart"), visible: true, variant: "primary", state: confirmRestart.state, reason: confirmRestart.reason, activate: () => onIntent({ type: "confirmRestart" }) }}>
      {/* The work the restart stops, each in its own row, then what happens (Studio 660). */}
      <SheetParts t={t} language={lang} title={t("launcher.restart")} effect={t("sheet.restart.effect")} facts={[
        ...work.rows.map((row): PropertyRowSpec => ({ family: "property", id: coreWorkKey(row), label: t("core.work"), value: { kind: "scope", name: row.thread_title || row.thread_id } })),
        ...work.partial ? [{ family: "property", id: "partial", label: t("core.work"), value: { kind: "scope", name: t("core.partial") } } satisfies PropertyRowSpec] : []]} />
    </WorkSheet> : null}
  </>;
}

import { useEffect, useRef, useState } from "preact/hooks";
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

import { protocolRefusalText } from "./StartupTroubleshooting";

const coreHref = formatRoute({ view: "settings", section: "core" });
const knownStages = new Set<StartupStage>(["database", "database_pragmas", "database_migration", "database_validate", "database_foreign_keys", "database_quick_check"]);

export function coreState(model: AppModel) {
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
  return { phase, instance, managed, lifecycle, label, stageLabel };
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

type Snapshot = { instance: string; rows: readonly WorkItem[]; complete: boolean };
// Confirmation retains identity and coverage, not a second copy of the displayed rows.
const workStamp = (snapshot: Snapshot) => JSON.stringify([snapshot.instance, snapshot.complete, snapshot.rows.map(coreWorkKey).sort()]);

type Manual = "restart" | "stop";

export function CoreSettings({ model }: { model: AppModel }) {
  const t = model.t.value;
  const { instance, managed, lifecycle, phase, label, stageLabel } = coreState(model);
  const allowed = model.data.coreManagement.value;
  const desktop = model.data.desktop.value;
  const [confirmExit, setConfirmExit] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const exitOpener = useRef<HTMLButtonElement>(null);
  const [restartStamp, setRestartStamp] = useState<string>();
  const [feedback, setFeedback] = useState<string>();
  const [busy, setBusy] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const refused = instance && instance === model.coreShutdownRefusal.value?.instance ? model.coreShutdownRefusal.value : undefined;
  const pending = model.config.pendingRestart.value;
  const { snapshot, error } = model.data.coreWork.value;
  const current = snapshot?.instance === instance ? snapshot : undefined;
  const rows = current?.rows ?? [];
  const available = !error && current !== undefined && (current.complete || current.rows.length > 0);
  const confirmationChanged = !!restartStamp && (!!error || !current || restartStamp !== workStamp(current));
  const ownerState = model.data.owner.value.state;
  const canStart = allowed && (ownerState === "unreachable" || ownerState === "protocol_refused") && !!lifecycle && ["stopped", "exited", "failed", "external"].includes(lifecycle.phase);
  const canStop = allowed && !refused && (phase === "starting" ? lifecycle?.phase === "starting" && !instance : phase === "running" && !!instance && (!lifecycle || managed || ["external", "exited", "stopped", "failed"].includes(lifecycle.phase)));

  const pageBlock = busy ? t("core.actionPending") : available ? undefined
    : t(error ? "core.restartWorkUnavailable" : !current ? "core.reading" : "core.partial");
  const showWorkStatus = !managed || busy || available;
  const confirmationBlock = confirmationChanged ? t("core.changed") : !canStop || !managed ? t("core.restartOwnerChanged") : busy ? t("core.actionPending") : undefined;

  useEffect(() => {
    const handle = model.data.watchCoreStatus();
    return () => handle.close();
  }, [model]);
  const execute = async (action: Manual) => {
    setFeedback(undefined);
    if (managed || phase === "starting") {
      if (!model.data.link.launcherAction(action, instance)) setFeedback(t("core.notSent"));
    } else if (instance && action === "stop") {
      setBusy(true);
      const out = await model.ops.ownerShutdown(instance);
      if (!out.ok) {
        if (out.error.kind === "owner" && out.error.code === "invalid_state" && out.error.message === "shutdown is only available for serve owners") model.coreShutdownRefusal.value = { instance, message: `invalid_state: ${out.error.message}` };
        else setFeedback(out.error.message);
      }
      setBusy(false);
    }
  };
  const requestRestart = () => {
    if (!available || !current) return;
    if (!current.rows.length && current.complete) { void execute("restart"); return; }
    setRestartStamp(workStamp(current));
  };
  const buttons = <>{canStart ? <Button variant="primary" onClick={() => { if (!model.data.link.launcherAction("start")) setFeedback(t("core.notSent")); }}><Icon role="core.start" size="small" /><span data-icon-label="">{t("core.start")}</span></Button> : null}
    {managed ? <Button variant="primary" disabled={!!pageBlock} disabledReason={pageBlock ?? ""} buttonRef={opener} onClick={requestRestart}><Icon role="action.retry" size="small" /><span data-icon-label="">{t("launcher.restart")}</span></Button> : null}
    {canStop ? <Button variant="warn" disabled={busy} disabledReason={t("core.actionPending")} onClick={() => void execute("stop")}>{t("core.stop")}</Button> : null}
    {desktop ? <Button buttonRef={exitOpener} onClick={() => setConfirmExit(true)}>{t("launcher.exit")}</Button> : null}</>;
  const work = (items: readonly WorkItem[], links: boolean) => <ul class="steps-list">{items.map(row => {
    const href = formatRoute({ view: "conversation", threadId: row.thread_id });
    const text = `${row.thread_title || row.thread_id} · ${t(row.kind === "shell" ? "core.shell" : "core.run")}`;
    return <li key={coreWorkKey(row)}>{links ? <a class="nav-link" href={href} onClick={event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (row.kind === "shell") model.coreActivityThread.value = row.thread_id;
      model.navigate({ view: "conversation", threadId: row.thread_id });
    }}>{text}</a> : text}</li>;
  })}</ul>;
  const dataDir = model.data.dataDir.value;
  const command = dataDir ? `shellboy serve --data-dir '${dataDir.replaceAll("'", "'\\''")}'` : undefined;

  return <>
    <PageHeader title={t("set.section.core")} description={t("set.sub.core")} actions={buttons} />
    <Section headingRef={heading} title={label} sub={stageLabel}>
      {instance ? <KeyValue rows={[{ key: t("core.instance"), value: instance, mono: true }, { key: t("core.source"), value: t(managed ? "core.managed" : "core.external") }, ...(managed && lifecycle?.ready_at_ms ? [{ key: t("core.readyAt"), value: new Date(lifecycle.ready_at_ms).toLocaleString(model.lang.value) }] : [])]} /> : null}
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
    {desktop && confirmExit ? <WorkSheet open role="alertdialog" dismissOnOutside={false} title={t("launcher.exit")} close={{ label: t("core.cancel"), placement: "footer", focus: "initial" }} onClose={() => setConfirmExit(false)} getReturnFocusTarget={() => exitOpener.current} footerActions={<Button variant="warn" onClick={() => {
      setConfirmExit(false);
      setFeedback(model.data.link.launcherAction("exit") ? undefined : t("launcher.exitNotSent"));
    }}>{t("launcher.exit")}</Button>}>
      <p>{t("launcher.exitScope")}</p>
    </WorkSheet> : null}
    {restartStamp ? <WorkSheet open role="alertdialog" dismissOnOutside={false} title={t("launcher.restart")} close={{ label: t("core.cancel"), focus: "initial" }} onClose={() => setRestartStamp(undefined)} committedReturn getReturnFocusTarget={() => visibleFocusTarget(opener.current) ?? heading.current}>
      <div>{t("core.interrupted")}</div><div>{t("core.rule")}</div>{work(current?.rows ?? [], false)}
      {current && !current.complete ? <div>{t("core.partial")}</div> : null}
      <Button variant="primary" disabled={!!confirmationBlock} disabledReason={confirmationBlock ?? ""} onClick={() => { setRestartStamp(undefined); void execute("restart"); }}>{t("launcher.restart")}</Button>
    </WorkSheet> : null}
  </>;
}

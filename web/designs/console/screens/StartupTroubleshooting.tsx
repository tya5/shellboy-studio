import { useState } from "preact/hooks";
import type { LauncherState, StartupStage } from "../../../data/src/protocol";
import type { AppModel } from "../../../ui-core/src";
import type { Translate } from "../../../ui-core/src/i18n";
import { Button } from "../system/components/Button";
import { EmptyState } from "../system/components/EmptyState";
import { KeyValue } from "../system/components/KeyValue";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { Section } from "../system/components/Section";
import { StatusMark } from "../system/components/StatusMark";

function startupMessage(stage: StartupStage | null | undefined, t: Translate): string {
  switch (stage) {
    case "database_migration": return t("core.migrating");
    case "database_quick_check": return t("core.startup.quickCheck");
    case "interrupted_work": return t("core.startup.interruptedWork");
    case "database": case "database_pragmas": case "database_validate": case "database_foreign_keys":
      return t("core.checking");
    case "configuration": case "owner_lock": case "control": case "endpoint": case "closing":
      return `${t("core.stage")}: ${t(`core.startup.${stage}`)}`;
    default: return t("desktop.failure.wait");
  }
}

export function StartupProgress({ stage, t, onQuit, quitNotSent }: { stage: StartupStage | null | undefined; t: Translate; onQuit: () => void; quitNotSent: boolean }) {
  return <main class="startup-progress">
    <PageHeader title={t("core.starting")} />
    <div role="status"><StatusMark status="running" label={startupMessage(stage, t)} /></div>
    <div>
      <Button onClick={onQuit}>{t("launcher.exit")}</Button>
      {quitNotSent ? <Notice tone="bad">{t("launcher.exitNotSent")}</Notice> : null}
    </div>
  </main>;
}

export function StartupTroubleshooting({ model, state, t }: { model: AppModel; state: LauncherState; t: Translate }) {
  const [feedback, setFeedback] = useState("");
  const cause = state.failure?.kind ?? "owner_failure";
  const title = t(`desktop.failure.${cause}`);
  const guidance = state.startup_stage === "owner_lock" ? "ownerLock"
    : cause === "configuration" || state.startup_stage === "configuration" ? "checkConfig"
    : cause === "protocol_mismatch" ? "checkVersion" : "logs";
  const rows = [
    ...(state.failure ? [{ key: t(cause === "exited_before_ready" ? "desktop.failure.status" : "desktop.failure.happened"), value: state.failure.message }] : []),
    ...(state.startup_diagnostic ? [{ key: t("desktop.failure.diagnostic"), value: state.startup_diagnostic }] : []),
    ...(state.studio_log ? [{ key: t("desktop.failure.studioLog"), value: state.studio_log }] : []),
    ...(state.core_log ? [{ key: t("desktop.failure.coreLog"), value: state.core_log }] : []),
    { key: t("core.stage"), value: state.startup_stage ?? t("desktop.failure.unknown") },
    { key: t("desktop.failure.directory"), value: model.data.dataDir.value ?? t("desktop.failure.unknown") },
  ];
  return <main class="startup-troubleshooting">
    <PageHeader title={t("desktop.failure.title")} />
    <EmptyState role="status.error" title={title} body={t(`desktop.failure.${guidance}`)}>
      <Button variant="primary" onClick={() => {
        if (!model.data.link.launcherAction("start")) setFeedback(t("core.notSent"));
      }}>{t("desktop.failure.retry")}</Button>
    </EmptyState>
    <Section title={t("desktop.failure.details")}>
      <KeyValue rows={rows} />
      <CopyDetails t={t} text={[title, ...rows.map(row => `${row.key}: ${row.value}`)].join("\n")} />
      <p role="status">{feedback}</p>
    </Section>
  </main>;
}

function CopyDetails({ t, text }: { t: Translate; text: string }) {
  const [message, setMessage] = useState("");
  return <>
    <Button variant="ghost" onClick={async () => {
      try {
        await navigator.clipboard.writeText(text);
        setMessage(t("desktop.failure.copied"));
      } catch {
        setMessage(t("desktop.failure.copyUnavailable"));
      }
    }}>{t("desktop.failure.copy")}</Button>
    {message ? <span role="status">{message}</span> : null}
  </>;
}

export function SetupWarning({ t, warning, dataDir, log }: { t: Translate; warning: string; dataDir?: string; log?: string | null }) {
  const title = t("desktop.setup.warning");
  const rows = [
    { key: t("desktop.failure.happened"), value: warning },
    ...(dataDir ? [{ key: t("desktop.failure.directory"), value: dataDir }] : []),
    ...(log ? [{ key: t("desktop.failure.studioLog"), value: log }] : []),
  ];
  return <Notice title={title} actions={<CopyDetails t={t} text={[title, ...rows.map(row => `${row.key}: ${row.value}`)].join("\n")} />}>
    <KeyValue rows={rows} />
  </Notice>;
}

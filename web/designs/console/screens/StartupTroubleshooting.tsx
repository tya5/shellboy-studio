import { useState } from "preact/hooks";
import type { ApiError, LauncherState, StartupStage } from "../../../data/src/protocol";
import type { AppModel } from "../../../ui-core/src";
import type { Translate } from "../../../ui-core/src/i18n";
import { Button } from "../system/components/Button";
import { EmptyState } from "../system/components/EmptyState";
import { KeyValue } from "../system/components/KeyValue";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { Section } from "../system/components/Section";

export function startupMessage(stage: StartupStage | null | undefined, t: Translate): string {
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

function startupLocationFacts(state: LauncherState, dataDir: string | undefined, t: Translate) {
  return [
    ...(state.studio_log ? [{ key: t("desktop.failure.studioLog"), value: state.studio_log }] : []),
    ...(state.core_log ? [{ key: t("desktop.failure.coreLog"), value: state.core_log }] : []),
    { key: t("core.stage"), value: state.startup_stage ? startupMessage(state.startup_stage, t) : t("desktop.failure.unknown") },
    { key: t("desktop.failure.directory"), value: dataDir ?? t("desktop.failure.unknown") },
  ];
}

export function protocolRefusalText(error: ApiError, t: Translate): string {
  const details = error.details;
  const facts = details && typeof details === "object" ? details as Record<string, unknown> : {};
  const version = (key: string) => {
    const value = facts[key];
    return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
  };
  const client = version("client_protocol_version");
  const core = version("owner_protocol_version");
  return [error.message,
    client === undefined ? undefined : `${t("conn.clientProtocol")}: ${client}`,
    core === undefined ? undefined : `${t("conn.ownerProtocol")}: ${core}`,
    typeof facts.owner_version === "string" && facts.owner_version ? `${t("studio.ownerVersion")}: ${facts.owner_version}` : undefined,
    error.hint,
  ].filter(Boolean).join(" · ");
}

export function StartupTroubleshooting({ model, state, t }: { model: AppModel; state: LauncherState; t: Translate }) {
  const [feedback, setFeedback] = useState("");
  const cause = state.failure?.kind ?? "owner_failure";
  const title = t(`desktop.failure.${cause}`);
  const guidance = state.startup_stage === "owner_lock" ? "ownerLock"
    : cause === "configuration" || state.startup_stage === "configuration" ? "checkConfig"
    : cause === "protocol_mismatch" ? undefined : "logs";
  const owner = model.data.owner.value;
  const refusal = cause === "protocol_mismatch" && owner.state === "protocol_refused" ? owner.error : undefined;
  const rows = [
    ...(state.failure ? [{ key: t(cause === "exited_before_ready" ? "desktop.failure.status" : "desktop.failure.happened"), value: refusal ? protocolRefusalText(refusal, t) : state.failure.message }] : []),
    ...(state.startup_diagnostic && state.startup_diagnostic !== state.failure?.message ? [{ key: t("desktop.failure.diagnostic"), value: state.startup_diagnostic }] : []),
    ...startupLocationFacts(state, model.data.dataDir.value, t),
  ];
  return <main class="startup-troubleshooting">
    <PageHeader title={t("desktop.failure.title")} />
    <EmptyState role="status.error" title={title} body={guidance ? t(`desktop.failure.${guidance}`) : undefined}>
      <Button variant="primary" onClick={() => {
        if (!model.data.link.launcherAction("start")) setFeedback(t("core.notSent"));
      }}>{t("desktop.failure.retry")}</Button>
    </EmptyState>
    <Section title={t("desktop.failure.details")}>
      <KeyValue rows={rows} />
      <CopyDetails t={t} text={[title, ...rows.map(row => `${row.key}: ${row.value}`), ...(state.startup_stage ? [`stage: ${state.startup_stage}`] : [])].join("\n")} />
      <p role="status">{feedback}</p>
    </Section>
  </main>;
}

export function CopyDetails({ t, text }: { t: Translate; text: string }) {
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

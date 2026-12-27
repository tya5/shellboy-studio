import { useRef, useState } from "preact/hooks";
import type { LauncherState, ProtocolRefusal, StartupStage } from "../../../data/src/protocol";
import { protocolVersionFacts } from "../../../ui-core/src/refusal-words";
import type { Translate } from "../../../ui-core/src/i18n";
import { Button } from "../system/components/Button";
import { EmptyState } from "../system/components/EmptyState";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { Section } from "../system/section/Section";
import type { PropertyRowSpec } from "../system/section/spec";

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

function protocolDiagnostic(refusal: ProtocolRefusal, t: Translate): string {
  return [refusal.message,
    ...protocolVersionFacts(t, refusal),
    refusal.hint,
  ].filter(Boolean).join("; ");
}

export function StartupTroubleshooting({ state, t, dataDir, onRetry }: { state: LauncherState; t: Translate; dataDir?: string; onRetry(): boolean }) {
  const [retryMessage, setRetryMessage] = useState("");
  const cause = state.failure?.kind ?? "owner_failure";
  const title = t(`desktop.failure.${cause}`);
  const guidance = state.startup_stage === "owner_lock" ? "ownerLock"
    : cause === "configuration" || state.startup_stage === "configuration" ? "checkConfig"
    : cause === "protocol_mismatch" ? undefined : "logs";
  const failure = state.failure;
  const message = failure?.kind === "protocol_mismatch" ? protocolDiagnostic(failure.message, t) : failure?.message;
  const rows = [
    ...(state.failure ? [{ key: t(cause === "exited_before_ready" ? "desktop.failure.status" : "desktop.failure.happened"), value: message }] : []),
    ...(state.startup_diagnostic && state.startup_diagnostic !== (failure?.kind === "protocol_mismatch" ? failure.message.message : failure?.message) ? [{ key: t("desktop.failure.diagnostic"), value: state.startup_diagnostic }] : []),
    ...startupLocationFacts(state, dataDir, t),
  ];
  const details = [title, ...rows.map(row => `${row.key}: ${row.value}`), ...(state.startup_stage ? [`stage: ${state.startup_stage}`] : [])].join("\n");
  const copy = useCopyDetails(t, details);
  return <main class="startup-troubleshooting">
    <PageHeader title={t("desktop.failure.title")} />
    <EmptyState role="status.error" title={title} body={guidance ? t(`desktop.failure.${guidance}`) : undefined}>
      <Button variant="retry" onClick={() => {
        setRetryMessage(onRetry() ? "" : t("core.notSent"));
      }}>{t("desktop.failure.retry")}</Button>
    </EmptyState>
    <Section t={t} subject="startup-diagnostics" spec={{ title: t("desktop.failure.details"), state: "ready", rows: diagnosticRows(rows),
      headingAction: { kind: "action", label: copy.label, run: copy.run },
    }} />
    <div>
      <p role="status">{copy.message}</p>
      <p role="status">{retryMessage}</p>
    </div>
  </main>;
}

function useCopyDetails(t: Translate, text: string) {
  const [message, setMessage] = useState("");
  const current = useRef(0);
  return { label: t("desktop.failure.copy"), message, run: async () => {
    const attempt = ++current.current;
    setMessage("");
    let word: "desktop.failure.copied" | "desktop.failure.copyUnavailable";
    try { await navigator.clipboard.writeText(text); word = "desktop.failure.copied"; }
    catch { word = "desktop.failure.copyUnavailable"; }
    if (attempt === current.current) setMessage(t(word));
  } };
}

export function CopyDetails({ t, text }: { t: Translate; text: string }) {
  const copy = useCopyDetails(t, text);
  return <>
    <Button variant="ghost" onClick={copy.run}>{copy.label}</Button>
    {copy.message ? <span role="status">{copy.message}</span> : null}
  </>;
}

/** Startup details for a setup warning or a desktop diagnostic; the band's 起動の詳細 sheet shows it (#552). */
export function SetupWarning({ t, title = t("desktop.setup.warning"), warning, dataDir, log }: { t: Translate; title?: string; warning: string; dataDir?: string; log?: string | null }) {
  const rows = [
    { key: t("desktop.failure.happened"), value: warning },
    ...(dataDir ? [{ key: t("desktop.failure.directory"), value: dataDir }] : []),
    ...(log ? [{ key: t("desktop.failure.studioLog"), value: log }] : []),
  ];
  return <>
    <Notice title={title} actions={<CopyDetails t={t} text={[title, ...rows.map(row => `${row.key}: ${row.value}`)].join("\n")} />} />
    <Section t={t} subject="startup-diagnostics" spec={{ title: t("desktop.failure.details"), state: "ready", rows: diagnosticRows(rows) }} />
  </>;
}

function diagnosticRows(rows: readonly { key: string; value?: string }[]): PropertyRowSpec[] {
  return rows.map(row => ({ family: "property", id: row.key, label: row.key, value: row.value ? { kind: "scope", name: row.value } : { kind: "missing" } }));
}

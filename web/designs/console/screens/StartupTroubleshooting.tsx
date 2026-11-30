import { useState } from "preact/hooks";
import type { LauncherState } from "../../../data/src/protocol";
import type { AppModel } from "../../../ui-core/src";
import type { Translate } from "../../../ui-core/src/i18n";
import { Button } from "../system/components/Button";
import { EmptyState } from "../system/components/EmptyState";
import { KeyValue } from "../system/components/KeyValue";
import { PageHeader } from "../system/components/PageHeader";
import { Section } from "../system/components/Section";

export function StartupTroubleshooting({ model, state, t }: { model: AppModel; state: LauncherState; t: Translate }) {
  const [feedback, setFeedback] = useState("");
  const cause = state.phase === "starting" ? "starting" : state.failure?.kind ?? "owner_failure";
  const title = t(`desktop.failure.${cause}`);
  const guidance = state.startup_stage === "owner_lock" ? "ownerLock"
    : cause === "starting" ? "wait" : cause === "configuration" || state.startup_stage === "configuration" ? "checkConfig"
    : cause === "protocol_mismatch" ? "checkVersion" : "logs";
  const rows = [
    ...(state.failure ? [{ key: t(cause === "exited_before_ready" ? "desktop.failure.status" : "desktop.failure.happened"), value: state.failure.message }] : []),
    ...(state.startup_diagnostic ? [{ key: t("desktop.failure.diagnostic"), value: state.startup_diagnostic }] : []),
    ...(state.studio_log ? [{ key: t("desktop.failure.studioLog"), value: state.studio_log }] : []),
    ...(state.core_log ? [{ key: t("desktop.failure.coreLog"), value: state.core_log }] : []),
    { key: t("core.stage"), value: state.startup_stage ?? model.data.startupStage.value ?? t("desktop.failure.unknown") },
    { key: t("desktop.failure.directory"), value: model.data.dataDir.value ?? t("desktop.failure.unknown") },
  ];
  return <main class="startup-troubleshooting">
    <PageHeader title={t("desktop.failure.title")} />
    <EmptyState role="status.error" title={title} body={t(`desktop.failure.${guidance}`)}>
      {state.phase !== "starting" ? <Button variant="primary" onClick={() => {
        if (!model.data.link.launcherAction("start")) setFeedback(t("core.notSent"));
      }}>{t("desktop.failure.retry")}</Button> : null}
    </EmptyState>
    <Section title={t("desktop.failure.details")}>
      <KeyValue rows={rows} />
      <Button variant="ghost" onClick={async () => {
        try {
          await navigator.clipboard.writeText([title, ...rows.map(row => `${row.key}: ${row.value}`)].join("\n"));
          setFeedback(t("desktop.failure.copied"));
        } catch {
          setFeedback(t("desktop.failure.copyUnavailable"));
        }
      }}>{t("desktop.failure.copy")}</Button>
      <p role="status">{feedback}</p>
    </Section>
  </main>;
}

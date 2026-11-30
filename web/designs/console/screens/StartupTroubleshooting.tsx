import { useEffect, useRef, useState } from "preact/hooks";
import type { CallHandle } from "../../../data/src/link";
import type { LauncherState } from "../../../data/src/protocol";
import type { AppModel } from "../../../ui-core/src";
import type { Translate } from "../../../ui-core/src/i18n";
import { Button } from "../system/components/Button";
import { EmptyState } from "../system/components/EmptyState";
import { KeyValue } from "../system/components/KeyValue";
import { PageHeader } from "../system/components/PageHeader";
import { Section } from "../system/components/Section";

export function StartupTroubleshooting({ model, state, t }: { model: AppModel; state: LauncherState; t: Translate }) {
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState("");
  const pending = useRef<CallHandle>();
  useEffect(() => () => pending.current?.cancel(), []);
  const cause = state.phase === "starting" ? "starting" : state.failure?.kind ?? "owner_failure";
  const title = t(`desktop.failure.${cause}`);
  const rows = [
    ...(state.failure ? [{ key: t(cause === "exited_before_ready" ? "desktop.failure.status" : "desktop.failure.happened"), value: state.failure.message }] : []),
    { key: t("core.stage"), value: model.data.startupStage.value ?? t("desktop.failure.unknown") },
    { key: t("desktop.failure.directory"), value: model.data.dataDir.value ?? t("desktop.failure.unknown") },
  ];
  const retry = async () => {
    if (pending.current) return;
    if (state.phase !== "starting") {
      if (!model.data.link.launcherAction("start")) setFeedback(t("core.notSent"));
      return;
    }
    setChecking(true);
    const call = model.data.link.call("thread.list", { limit: 1 });
    pending.current = call;
    const result = await call.promise;
    if (pending.current !== call) return;
    pending.current = undefined;
    setChecking(false);
    setFeedback(t(result.ok ? "desktop.failure.responding" : "desktop.failure.notResponding"));
  };
  return <main class="startup-troubleshooting">
    <PageHeader title={t("desktop.failure.title")} />
    <EmptyState role="status.error" title={title} body={t(cause === "starting" ? "desktop.failure.check" : "desktop.failure.logs")}>
      <Button variant="primary" disabled={checking} onClick={() => void retry()}>{t("desktop.failure.retry")}</Button>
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

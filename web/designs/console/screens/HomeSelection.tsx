import { useRef } from "preact/hooks";
import { subjectState } from "../../../ui-core/src/accepted-page";
import { Section } from "../system/section/Section";
import type { AppModel } from "../../../ui-core/src/model";
import { Button, ActionRow } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { HomeProjection, HomeWriteButton, homeWriteFeedback } from "./ConversationHomeTrial";
import { running } from "../system/connection-status";

export function HomeReset({ model }: { model: AppModel }) {
  const selection = model.homeSelection;
  const choice = selection?.choice.value;
  if (!selection || !choice || choice.kind === "standard") return null;
  return <HomeWriteButton model={model} kind="reset" run={origin => void selection.write({ kind: "reset", revision: choice.revision }, undefined, origin)} />;
}

export function HomeRecovery({ model }: { model: AppModel }) {
  const selection = model.homeSelection;
  if (!selection || !selection.failed.value && selection.choice.value?.kind !== "broken") return null;
  const t = model.t.value;
  return <Notice banner tone="bad" actions={<ActionRow class="home-header-actions"><Button variant="retry" state={selection.reading.value ? running(t("common.loading")) : undefined} onClick={() => void selection.read()}>{t("action.retry")}</Button>
    <HomeReset model={model} /></ActionRow>}>{t("home.readFailed")}</Notice>;
}

export function KeptHome({ model }: { model: AppModel }) {
  const choice = model.homeSelection?.choice.value;
  const directory = model.data.ownerDataDir.value;
  const t = model.t.value;
  if (choice?.kind !== "kept" || !directory) return <p role="status">{t("common.loading")}</p>;
  const { record, profile } = choice;
  const thread = record.schedule_thread_id;
  return <HomeProjection key={choice.revision} model={model} directory={directory} profile={profile} thread={thread}
    openSchedule={(id, opener) => {
      if (!thread || model.route.peek().view !== "home") return;
      model.openThread(thread);
      if (model.route.peek().view === "conversation" && model.route.peek().threadId === thread) model.openInPanel({ kind: "schedule", id }, opener, true);
    }} />;
}

export function HomeSettings({ model }: { model: AppModel }) {
  const origin = useRef({}).current;
  const selection = model.homeSelection;
  if (!selection) return null;
  const choice = selection.choice.value;
  const action = selection.action.value;
  const t = model.t.value;
  const offline = model.connection.value !== "connected";
  const feedback = action?.origin === origin ? homeWriteFeedback(t, action.result, true) : undefined;
  const state = subjectState({ loaded: !!choice, firstLoading: selection.reading.value, error: selection.failed.value || choice?.kind === "broken" ? true : undefined,
    readiness: offline ? "unavailable" : "ready" });
  return <Section t={t} subject="settings-home" spec={{ title: t("home.startPage"), state,
    retry: { run: () => void selection.read(), busy: selection.reading.value, blockedBy: offline ? "connection" : undefined },
    headingAction: choice && choice.kind !== "standard" ? { kind: "action", label: t("home.reset"),
      block: action && !action.result ? { kind: "running", words: t("common.loading") } : offline ? { kind: "connection" } : undefined,
      run: () => void selection.write({ kind: "reset", revision: choice.revision }, undefined, origin) } : undefined,
    rows: choice ? [{ family: "property", id: "start", label: t("home.startPage"),
      value: choice.kind === "broken" ? { kind: "missing" } : { kind: "text", text: choice.kind === "kept" ? choice.profile.title : t("home.standard") },
      feedback: feedback ? { kind: "error", message: feedback } : undefined }] : [] }} />;
}

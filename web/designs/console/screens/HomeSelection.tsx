import { useRef } from "preact/hooks";
import { subjectState } from "../../../ui-core/src/accepted-page";
import { Section } from "../system/section/Section";
import type { AppModel } from "../../../ui-core/src/model";
import { Button, ActionRow } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { HomeProjection, HomeWriteButton } from "./ConversationHomeTrial";
import { running } from "../system/connection-status";

function HomeReset({ model }: { model: AppModel }) {
  const selection = model.homeSelection;
  const choice = selection?.choice.value, directory = selection?.directory.value;
  if (!selection || !choice || !directory || choice.kind === "standard") return null;
  return <HomeWriteButton model={model} kind="reset" run={origin => void selection.write({ kind: "reset", directory, revision: choice.revision }, undefined, origin)} />;
}

export function HomeRecovery({ model }: { model: AppModel }) {
  const selection = model.homeSelection;
  if (!selection || !selection.failed.value && selection.choice.value?.kind !== "broken") return null;
  const t = model.t.value;
  return <Notice banner tone="bad" actions={<ActionRow align="end"><Button variant="retry" state={selection.reading.value ? running(t("common.loading")) : undefined} onClick={() => void selection.read()}>{t("action.retry")}</Button>
    <HomeReset model={model} /></ActionRow>}>{t("home.readFailed")}</Notice>;
}

export function KeptHome({ model, openSheet }: { model: AppModel; openSheet(): void }) {
  const choice = model.homeSelection?.choice.value;
  const directory = model.data.dataDir.value;
  const t = model.t.value;
  const ownerKey = model.data.ownerKey.value;
  if (choice?.kind !== "kept" || !ownerKey || !directory || directory !== model.data.ownerDataDir.value) return <p role="status">{t("common.loading")}</p>;
  const thread = choice.record.schedule_thread_id;
  return <HomeProjection key={choice.revision} model={model} directory={ownerKey} profile={choice.profile} thread={thread}
    openSchedule={(id, opener) => {
      if (!thread || model.route.peek().view !== "home") return;
      model.openThread(thread);
      if (model.route.peek().view !== "conversation" || model.route.peek().threadId !== thread) return;
      model.openInPanel({ kind: "schedule", id }, opener, true);
      openSheet();
    }} />;
}

export function HomeSettings({ model }: { model: AppModel }) {
  const origin = useRef({}).current;
  const selection = model.homeSelection;
  if (!selection) return null;
  const choice = selection.choice.value, directory = selection.directory.value;
  const action = selection.action.value;
  const t = model.t.value;
  const offline = model.connection.value !== "connected";
  const feedback = action?.origin === origin && action.feedback ? t(action.feedback) : undefined;
  const state = subjectState({ loaded: !!choice, firstLoading: selection.reading.value, error: selection.failed.value || choice?.kind === "broken" ? true : undefined,
    readiness: offline ? "unavailable" : "ready" });
  return <Section t={t} subject="settings-home" spec={{ title: t("home.startup"), state,
    retry: { run: () => void selection.read(), busy: selection.reading.value, blockedBy: offline ? "connection" : undefined },
    headingAction: choice && directory && choice.kind !== "standard" ? { kind: "action", label: t("home.reset"),
      block: action?.busy ? { kind: "running", words: t("common.loading") } : offline ? { kind: "connection" } : undefined,
      run: () => void selection.write({ kind: "reset", directory, revision: choice.revision }, undefined, origin) } : undefined,
    rows: choice ? [{ family: "property", id: "start", label: t("home.firstScreen"),
      value: choice.kind === "broken" ? { kind: "missing" } : { kind: "text", text: choice.kind === "kept" ? choice.profile.title : t("home.standard") },
      feedback: feedback ? { kind: "error", message: feedback } : undefined }] : [] }} />;
}

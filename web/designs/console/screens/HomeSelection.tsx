import type { AppModel } from "../../../ui-core/src/model";
import { Button, ActionRow } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { HomeProjection, HomeWriteButton } from "./ConversationHomeTrial";
import { running } from "../system/connection-status";

export function HomeReset({ model }: { model: AppModel }) {
  const selection = model.homeSelection;
  const choice = selection?.choice.value;
  if (!selection || !choice || choice.kind === "standard") return null;
  const location = model.route.value;
  return <HomeWriteButton model={model} kind="reset" run={() => {
    void selection.write({ kind: "reset", revision: choice.revision }, () => {
      if (location.view === "home" && model.route.peek() === location) model.navigate({ view: "conversation" }, "replace");
    });
  }} />;
}

export function HomeRecovery({ model }: { model: AppModel }) {
  const selection = model.homeSelection;
  if (!selection || !selection.failed.value && selection.choice.value?.kind !== "broken") return null;
  const t = model.t.value;
  return <Notice tone="bad" actions={<ActionRow><Button variant="retry" state={selection.reading.value ? running(t("common.loading")) : undefined} onClick={() => void selection.read()}>{t("action.retry")}</Button>
    <HomeReset model={model} /></ActionRow>}>{t("home.readFailed")}</Notice>;
}

export function KeptHome({ model }: { model: AppModel }) {
  const choice = model.homeSelection?.choice.value;
  const directory = model.data.ownerDataDir.value;
  const t = model.t.value;
  if (choice?.kind !== "kept" || !directory) return <p role="status">{t("common.loading")}</p>;
  const { record, profile } = choice;
  const thread = record.schedule_thread_id;
  return <HomeProjection key={choice.revision} model={model} directory={directory} profile={profile} thread={thread} actions={<HomeReset model={model} />}
    openSchedule={(id, opener) => {
      if (!thread || model.route.peek().view !== "home") return;
      model.openThread(thread);
      if (model.binding.peek()?.threadId === thread) model.openInPanel({ kind: "schedule", id }, opener, true);
    }} />;
}

import { subjectState } from "../../../ui-core/src/accepted-page";
import type { AppModel } from "../../../ui-core/src/model";
import { bridgeOpen } from "../../../ui-core/src/owner-connection";
import type { StartSelection } from "../../../ui-core/src/start-selection";
import { Section } from "../system/section/Section";

/** Runs one change of the start choice; why it did not take effect goes to the page's error line. */
export function changeStart(model: AppModel, change: (start: StartSelection) => ReturnType<StartSelection["reset"]>): void {
  const claim = model.bandFeedback.peek().claim();
  void change(model.startSelection!).then(problem => claim.settle(problem && model.t.peek()(problem)));
}

/** What opens when Studio starts: the chosen App by its kept title, or the default. */
export function StartSettings({ model }: { model: AppModel }) {
  const start = model.startSelection;
  if (!start) return null;
  const t = model.t.value, choice = start.choice.value, offline = !bridgeOpen(model.data);
  const state = subjectState({ loaded: !!choice, firstLoading: start.reading.value, error: start.failed.value || choice?.kind === "broken" ? true : undefined,
    readiness: offline ? "unavailable" : "ready" });
  return <Section t={t} subject="settings-start" spec={{ title: t("start.startup"), state,
    retry: { run: () => void start.read(), busy: start.reading.value, blockedBy: offline ? "connection" : undefined },
    headingAction: choice && choice.kind !== "standard" ? { kind: "action", label: t("choice.reset"),
      block: start.busy.value ? { kind: "running", words: t("common.loading") } : offline ? { kind: "connection" } : undefined,
      run: () => changeStart(model, held => held.reset()) } : undefined,
    rows: choice ? [{ family: "property", id: "start", label: t("start.firstScreen"),
      value: choice.kind === "broken" ? { kind: "missing" } : { kind: "text", text: choice.kind === "kept" ? choice.record.title : t("start.default") } }] : [] }} />;
}

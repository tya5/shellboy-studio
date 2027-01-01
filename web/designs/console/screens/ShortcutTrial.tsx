import { useLayoutEffect, useRef } from "preact/hooks";
import type { AppModel } from "../../../ui-core/src/model";
import { ActionRow, Button } from "../system/components/Button";
import { PageHeader } from "../system/components/PageHeader";
import { ShortcutRows } from "./ShortcutsSettings";

/** A proposed shortcut set in place of the conversation's history, until it is kept or left. */
export function ShortcutTrial({ model, sidebarAvailable }: { model: AppModel; sidebarAvailable: boolean }) {
  const keys = model.shortcuts!, trial = keys.trial.value!, t = model.t.value;
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { back.current?.focus({ preventScroll: true }); }, [trial]);
  return <div class="shortcuts-settings shortcut-trial"><PageHeader title={trial.record.label ?? trial.record.slug}
    actions={<ActionRow align="end"><Button variant="ghost" buttonRef={back} onClick={() => keys.back()}>{t("choice.return")}</Button>
    <Button variant="primary" state={!keys.saved.value || keys.busy.value ? { kind: "unavailable", keepsFocus: true } : undefined}
      onClick={() => void keys.keep()}>{t("shortcuts.keep")}</Button></ActionRow>} />
  {keys.trialFeedback.value && <ActionRow><span role="status">{t(keys.trialFeedback.value === "unconfirmed" ? "choice.unconfirmed" : keys.trialFeedback.value === "stale" ? "shortcuts.stale" : "shortcuts.readFailed")}</span>
    <Button variant="retry" onClick={() => void keys.read(trial.id)}>{t("action.retry")}</Button></ActionRow>}
  <ShortcutRows model={model} sidebarAvailable={sidebarAvailable} trial /></div>;
}

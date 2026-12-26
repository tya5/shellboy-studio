import type { Ref } from "preact";
import { studioStorageGroups, type StudioStorageTotal as Total, type StudioStorageTotals } from "../../../data/src";
import { formatBytes } from "../../../ui-core/src";
import type { Translate } from "../../../ui-core/src/i18n";
import { deleteAction, type DeletableGroup, type StudioStorageIntent, type StudioStorageState } from "./studio-storage-state";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { Section } from "../system/section/Section";
import type { ListRowSpec } from "../system/section/spec";
import { countFact } from "../system/components/StableValue";
import { WorkSheet } from "../system/components/WorkSheet";
import { ACTION_PENDING, running, UNAVAILABLE } from "../system/connection-status";
export function StudioStorageView({ view, heading, returnFocus, onIntent }: {
  view: { state: StudioStorageState; totals?: StudioStorageTotals | null; t: Translate };
  heading?: Ref<HTMLHeadingElement>;
  returnFocus(group: DeletableGroup): HTMLElement | null;
  onIntent(intent: StudioStorageIntent, opener?: HTMLButtonElement): void;
}) {
  const { state, totals, t } = view;
  const { feedback, selection, failure } = state;
  // Only this sheet's own delete runs in it; a delete sent from an earlier sheet holds its button (Studio 635).
  const pending = !!selection && state.deletion?.selection === selection;
  const sheetAction = pending ? running(t(ACTION_PENDING)) : state.deletion ? UNAVAILABLE : undefined;
  const amount = (total: Total) => t("studioStorage.amount", { count: total.count, size: formatBytes(total.bytes) });
  const rows = studioStorageGroups.map((group): ListRowSpec => {
    const total = totals?.[group];
    const title = t(`studioStorage.${group}`);
    const action = deleteAction(total);
    return { family: "list", id: group, title, mark: { kind: "icon", icon: "artifact.unknown" }, target: { kind: "none" },
      storageTotal: total && !total.reason ? { count: countFact(total.count), bytes: total.bytes } : { unavailable: total?.reason ?? t("studioStorage.unavailable") },
      control: group === "guides" ? undefined : { kind: "icon", icon: "action.delete", label: t("studioStorage.deleteGroup", { group: title }),
        block: action.kind === "empty" ? { kind: "reason", words: t("studioStorage.empty") } : action.kind === "unavailable" ? { kind: "reason", words: t("studioStorage.deleteUnavailable") } : undefined,
        run: opener => { if (action.kind === "ready" && opener) onIntent({ type: "select", group }, opener); } },
    };
  });
  return <>
  {feedback && <Notice tone="bad" title={feedback.title && t(feedback.title)} actions={<Button variant="retry" onClick={() => onIntent({ type: "list" })}>{t("studioStorage.retry")}</Button>}>{feedback.reason}</Notice>}
  <Section t={t} subject="studio-storage" spec={{ title: t("studioStorage.title"), headingRef: heading, state: "ready", rows }} />
  {selection && <WorkSheet open committedReturn role="alertdialog" dismissOnOutside={false}
    title={failure ? t(failure.title) : t("studioStorage.confirm", { group: t(`studioStorage.${selection.group}`) })}
    close={{ label: t("common.close"), placement: "compact-footer", focus: { transition: failure ? "failure" : "confirm" }, cancel: { label: t("core.cancel"), state: pending ? running(t(ACTION_PENDING)) : undefined } }}
    onClose={() => onIntent({ type: "close" })} getReturnFocusTarget={() => returnFocus(selection.group)} outcome={failure?.reason ? { kind: "refused", message: failure.reason } : undefined}
    footerActions={failure
      ? <Button variant="retry" state={sheetAction} onClick={() => onIntent({ type: "delete" })}>{t("studioStorage.retry")}</Button>
      : <Button variant="stop-confirm" state={sheetAction} onClick={() => onIntent({ type: "delete" })}>{t("studioStorage.delete")}</Button>}>
    {failure ? null : <p>{t("studioStorage.confirmBody", { amount: amount(selection.total) })}</p>}
  </WorkSheet>}</>;
}

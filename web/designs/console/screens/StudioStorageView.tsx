import type { Ref } from "preact";
import { studioStorageGroups, type StudioStorageTotal as Total, type StudioStorageTotals } from "../../../data/src";
import { formatBytes } from "../../../ui-core/src";
import type { Translate } from "../../../ui-core/src/i18n";
import { deleteAction, type DeletableGroup, type StudioStorageIntent, type StudioStorageState } from "./studio-storage-state";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { Section } from "../system/components/Section";
import { SettingRow } from "../system/components/SettingRow";
import { WorkSheet } from "../system/components/WorkSheet";
export function StudioStorageView({ view, heading, returnFocus, onIntent }: {
  view: { state: StudioStorageState; totals?: StudioStorageTotals | null; t: Translate };
  heading?: Ref<HTMLHeadingElement>;
  returnFocus(group: DeletableGroup): HTMLElement | null;
  onIntent(intent: StudioStorageIntent, opener?: HTMLButtonElement): void;
}) {
  const { state, totals, t } = view;
  const { feedback, selection, failure } = state;
  const pending = !!state.deletion;
  const amount = (total: Total) => t("studioStorage.amount", { count: total.count, size: formatBytes(total.bytes) });
  return <><Section headingRef={heading} title={t("studioStorage.title")} sub={t("studioStorage.scope")}>
    {feedback && <Notice tone="bad" actions={<Button variant="ghost" onClick={() => onIntent({ type: "list" })}>{t("studioStorage.retry")}</Button>}>{feedback}</Notice>}
    {studioStorageGroups.map(group => {
      const total = totals?.[group];
      const label = t(`studioStorage.${group}`);
      const action = deleteAction(total);
      return <SettingRow key={group} label={label} description={<>{total && !total.reason ? amount(total) : total?.reason ?? t("studioStorage.unavailable")}<br />{t(`studioStorage.${group}.note`)}</>}
        control={group === "guides" ? null : <Button variant="ghost" reasonSlot disabled={action.kind !== "ready"} disabledReason={action.kind === "empty" ? t("studioStorage.empty") : action.kind === "unavailable" ? t("studioStorage.deleteUnavailable") : undefined} aria-label={t("studioStorage.deleteGroup", { group: label })} onClick={event => {
          if (action.kind !== "ready") return;
          onIntent({ type: "select", group }, event.currentTarget);
        }}>{t("studioStorage.delete")}</Button>} />;
    })}
  </Section>
  {selection && <WorkSheet open committedReturn role="alertdialog" dismissOnOutside={false}
    title={failure ? t(failure.title) : t("studioStorage.confirm", { group: t(`studioStorage.${selection.group}`) })}
    close={{ label: t(failure ? "common.close" : "core.cancel"), placement: "compact-footer", focus: { transition: failure ? "failure" : "confirm" } }}
    onClose={() => onIntent({ type: "close" })} getReturnFocusTarget={() => returnFocus(selection.group)}
    footerActions={<Button variant={failure ? "warn" : "stop-confirm"} disabled={pending} disabledReason={t("activity.actionPending")} onClick={() => onIntent({ type: "delete" })}>{t(failure ? "studioStorage.retry" : "studioStorage.delete")}</Button>}>
    {failure ? <Notice tone="bad">{failure.reason}</Notice> : <p>{t("studioStorage.confirmBody", { amount: amount(selection.total) })}</p>}
  </WorkSheet>}</>;
}

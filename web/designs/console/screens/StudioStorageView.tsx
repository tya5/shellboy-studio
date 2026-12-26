import { refusalWords } from "../../../ui-core/src/refusal-words";
import type { Ref } from "preact";
import { studioStorageGroups, type StudioStorageTotals } from "../../../data/src";
import type { Translate } from "../../../ui-core/src/i18n";
import { deleteAction, type DeletableGroup, type StudioStorageIntent, type StudioStorageState } from "./studio-storage-state";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { Section } from "../system/section/Section";
import type { ListRowSpec } from "../system/section/spec";
import { countFact } from "../system/components/StableValue";
import { SheetParts, WorkSheet } from "../system/components/WorkSheet";
import { ACTION_PENDING, running, UNAVAILABLE } from "../system/connection-status";
export function StudioStorageView({ view, heading, returnFocus, onIntent }: {
  view: { state: StudioStorageState; totals?: StudioStorageTotals | null; t: Translate; language: string };
  heading?: Ref<HTMLHeadingElement>;
  returnFocus(group: DeletableGroup): HTMLElement | null;
  onIntent(intent: StudioStorageIntent, opener?: HTMLButtonElement): void;
}) {
  const { state, totals, t, language } = view;
  const { feedback, selection, failure } = state;
  // Only this sheet's own delete runs in it; a delete sent from an earlier sheet holds its button (Studio 635).
  const pending = !!selection && state.deletion?.selection === selection;
  const sheetAction = pending ? running(t(ACTION_PENDING)) : state.deletion ? UNAVAILABLE : undefined;

  const rows = studioStorageGroups.map((group): ListRowSpec => {
    const total = totals?.[group];
    const title = t(`studioStorage.${group}`);
    const action = deleteAction(total);
    const reviewable = group !== "guides" && action.kind === "ready";
    return { family: "list", id: group, title,
      storageValue: total && !total.reason ? { kind: "bytes", bytes: total.bytes } : { kind: "unreported" },
      storageFact: state.deletion?.selection.group === group ? t(ACTION_PENDING) : !reviewable && total
        ? total.reason ?? { count: countFact(total.count), pattern: t("studioStorage.items") } : undefined,
      target: reviewable ? { kind: "open", open: opener => onIntent({ type: "select", group }, opener) } : { kind: "none" },
    };
  });
  return <>
  {feedback && <Notice tone="bad" title={feedback.title && t(feedback.title)} actions={<Button variant="retry" onClick={() => onIntent({ type: "list" })}>{t("action.retry")}</Button>}>{refusalWords(t, feedback.title ? "studio.storage.delete" : "read", feedback.error)}</Notice>}
  <Section t={t} subject="studio-storage" spec={{ completeFacts: true, title: t("studioStorage.title"), headingRef: heading, state: "ready", rows }} />
  {selection && <WorkSheet t={t} open committedReturn role="alertdialog" dismissOnOutside={false}
    title={t(`studioStorage.${selection.group}`)}
    close={{ placement: "compact-footer", focus: { transition: failure ? "failure" : "confirm" }, cancel: { label: t("core.cancel"), state: pending ? running(t(ACTION_PENDING)) : undefined } }}
    onClose={() => onIntent({ type: "close" })} getReturnFocusTarget={() => returnFocus(selection.group)}
    outcome={failure ? { kind: "refused", message: t("refusal.joinSentences", { left: `${t(failure.title)}.`, right: refusalWords(t, "studio.storage.delete", failure.error) }), action: { run: () => onIntent({ type: "delete" }), state: sheetAction } } : undefined}
    confirmation={{ visible: !failure, label: t("studioStorage.delete"), state: sheetAction, activate: () => onIntent({ type: "delete" }) }}>
    <SheetParts t={t} language={language} title={t(`studioStorage.${selection.group}`)} facts={[
      { family: "property", id: "count", label: t("storage.sheet.items"), value: { kind: "exact", n: selection.total.count } },
      { family: "property", id: "total", label: t("storage.sheet.total"), value: { kind: "size", bytes: selection.total.bytes } },
    ]} effect={!failure ? t(`storage.sheet.studio.${selection.group}`) : undefined} />
  </WorkSheet>}</>;
}

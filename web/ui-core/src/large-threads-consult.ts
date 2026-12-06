import type { Translate } from "./i18n";
import type { LargeThreadReview } from "./large-threads";

type Facts = NonNullable<ReturnType<LargeThreadReview["consultFacts"]>>;

export function largeThreadsConsultText(t: Translate, facts: Facts, goal: string): string {
  return [t("storage.cleanupConsultRequest"), t("storage.cleanupConsultPreview"), t("storage.cleanupConsultConfirm"),
    ...(goal.trim() ? [`${t("storage.cleanupGoal")}: ${goal.trim()}`] : []), "",
    t("largeThreads.consultScope", { count: facts.rows.length }),
    ...(facts.stale ? [t("largeThreads.stale")] : []),
    ...(!facts.complete ? [t("largeThreads.partial")] : []),
    ...(facts.more ? [t("largeThreads.consultMore")] : []),
    ...facts.rows.map(({ id, observation, unreadable }) => `${id}: ${observation
      ? t("largeThreads.consultMeasured", { total: observation.total, history: observation.history, time: observation.measuredAt })
      : t(unreadable ? "largeThreads.unreadable" : "largeThreads.unmeasured")}`),
  ].join("\n");
}

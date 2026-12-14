import type { JSX, Ref } from "preact";
import type { Translate } from "../../../../../ui-core/src";
import { Icon } from "../Icon";
import { CountValue, describeCount, type CountFact } from "../StableValue";
import { StatusMark } from "../StatusMark";
import "./style.css";

export type WorkHeadingFact = { fact?: CountFact; caption: (numeral: string) => string; problem?: boolean; exception?: boolean };
type Props = JSX.HTMLAttributes<HTMLElement> & {
  headingRef?: Ref<HTMLElement>; counts: readonly WorkHeadingFact[]; status?: { running: boolean; label: string }; locale: string; t: Translate;
};

/** Use the same summary for ordinary and windowed History groups. */
export function WorkGroupHeading({ headingRef, counts, status, locale, t, ...summary }: Props) {
  const facts = counts.flatMap(({ fact, caption }) => describeCount(fact, locale, caption) ?? []);
  return <summary {...summary} ref={headingRef} data-work-heading="" aria-label={`${t("work.group")}: ${facts.join(", ") || t("work.textUnavailable")}${status ? `; ${status.label}` : ""}`}>
    <Icon role="work.group" />
    <span class="work-heading-counts">{counts.map(({ fact, caption, exception, problem }, i) =>
      <CountValue key={i} fact={fact} locale={locale} caption={caption} className={problem ? "work-heading-problem" : exception ? "muted" : undefined} />)}</span>
    <span class="work-heading-state">{status?.running ? <StatusMark shell status="running" label={status.label} /> : status && <span class="work-heading-problem">{status.label}</span>}</span>
  </summary>;
}

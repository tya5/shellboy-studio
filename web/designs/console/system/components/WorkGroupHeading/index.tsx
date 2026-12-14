import type { JSX, Ref } from "preact";
import type { Translate } from "../../../../../ui-core/src";
import { Icon, type IconRole } from "../Icon";
import { CountValue, type CountFact } from "../StableValue";
import { describeCount } from "../StableValue/spelling";
import { StatusMark } from "../StatusMark";
import "./style.css";

export type WorkHeadingFact = { fact?: CountFact; icon: IconRole; caption: (numeral: string) => string; problem?: boolean; exception?: boolean };
type Props = JSX.HTMLAttributes<HTMLElement> & {
  headingRef?: Ref<HTMLElement>; counts: readonly WorkHeadingFact[]; status?: { running: boolean; label: string }; locale: string; t: Translate;
};

/** Use the same summary for ordinary and windowed History groups. */
export function WorkGroupHeading({ headingRef, counts, status, locale, t, ...summary }: Props) {
  const facts = counts.flatMap(({ fact, caption }) => describeCount(fact, locale, caption) ?? []);
  return <summary {...summary} ref={headingRef} data-work-heading="" aria-label={`${t("work.group")}: ${facts.join(", ") || t("work.textUnavailable")}${status ? `; ${status.label}` : ""}`}>
    <Icon role="work.group" />
    <span class="work-heading-counts"><span class="work-heading-bank">{counts.map(({ fact, icon, caption, exception, problem }) =>
      <span key={icon} class={`work-heading-count${problem ? " work-heading-problem" : exception ? " muted" : ""}`}>
        <span class="work-heading-count-icon">{fact && <Icon role={icon} size="small" />}</span>
        <CountValue fact={fact} locale={locale} caption={caption} numeralOnly narrowCap={99} />
      </span>)}</span></span>
    <span class="work-heading-state">{status && <StatusMark shell status={status.running ? "running" : "failed"} label={status.label} />}</span>
  </summary>;
}

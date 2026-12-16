import type { JSX, Ref } from "preact";
import type { Translate } from "../../../../../ui-core/src";
import { Icon } from "../Icon";
import type { CountFact } from "../StableValue";
import { describeCount } from "../StableValue/spelling";
import { StatusMark } from "../StatusMark";
import "./style.css";

export type WorkHeadingFact = { fact?: CountFact; caption: (numeral: string) => string; problem?: boolean; exception?: boolean };
type Props = JSX.HTMLAttributes<HTMLElement> & {
  headingRef?: Ref<HTMLElement>; counts: readonly WorkHeadingFact[]; status?: { running: boolean; label: string }; locale: string; t: Translate;
};

/** Use the same summary for ordinary and windowed History groups. */
export function WorkGroupHeading({ headingRef, counts, status, locale, t, ...summary }: Props) {
  const facts = counts.map(count => ({ ...count, label: describeCount(count.fact, locale, count.caption) }));
  const label = facts.flatMap(fact => fact.label ?? []).join(", ");
  return <summary {...summary} ref={headingRef} data-work-heading="" aria-label={`${t("work.group")}: ${label || t("work.textUnavailable")}${status ? `; ${status.label}` : ""}`}>
    <span class="work-heading-chevron"><Icon role="group.expand" /></span>
    <Icon role="work.group" />
    <span class="tool-group-label work-heading-facts">{facts.map((fact, i) => fact.label && !fact.exception ? <span key={i}>{fact.label}</span> : null)}</span>
    <span class="work-heading-facts work-heading-exceptions">{facts.map((fact, i) => fact.label && fact.exception ? <span key={i} class={fact.problem ? "work-heading-problem" : "muted"}>{fact.label}</span> : null)}</span>
    {status ? status.running ? <StatusMark shell status="running" label={status.label} /> : <span class="work-heading-problem">{status.label}</span> : null}
  </summary>;
}

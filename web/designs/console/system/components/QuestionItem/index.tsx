import { CountValue, type CountFact } from "../StableValue";
import type { ComponentChildren, Ref } from "preact";
/** `blockedBy` names the element that says why the row cannot be opened; the row stays in place and focusable (Studio 608). */
export function QuestionItem({ title, count, locale, age, question, current, blockedBy, buttonRef, onClick }: { title: string; count?: CountFact; locale?: string; age?: ComponentChildren | undefined; question: string; current: boolean; blockedBy?: string | undefined; buttonRef?: Ref<HTMLButtonElement>; onClick: () => void }) {
  return (
    <button ref={buttonRef} type="button" class="qitem" aria-disabled={blockedBy ? true : undefined} aria-describedby={blockedBy} aria-current={current ? "true" : undefined}
      onClick={blockedBy ? undefined : onClick}>
      <small>
        <b>{title}</b><CountValue fact={count} locale={locale} />
        {age ? <span class="mono">{age}</span> : null}
      </small>
      <span>{question}</span>
    </button>
  );
}

import { CountValue, type CountFact } from "../StableValue";
import type { ComponentChildren } from "preact";
export function QuestionItem({ title, count, locale, age, question, current, disabled, onClick }: { title: string; count?: CountFact; locale?: string; age?: ComponentChildren | undefined; question: string; current: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" class="qitem" disabled={disabled} aria-current={current ? "true" : undefined} onClick={onClick}>
      <small>
        <b>{title}</b><CountValue fact={count} locale={locale} />
        {age ? <span class="mono">{age}</span> : null}
      </small>
      <span>{question}</span>
    </button>
  );
}

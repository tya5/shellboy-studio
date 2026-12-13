import { StableValue } from "../StableValue";
import type { ComponentChildren } from "preact";
export function QuestionItem({ title, count, age, question, current, disabled, onClick }: { title: string; count?: string; age?: ComponentChildren | undefined; question: string; current: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" class="qitem" disabled={disabled} aria-current={current ? "true" : undefined} onClick={onClick}>
      <small>
        <b>{title}</b><StableValue kind="count" value={count} />
        {age ? <span class="mono">{age}</span> : null}
      </small>
      <span>{question}</span>
    </button>
  );
}

import { Tooltip } from "../Tooltip";
import { Button } from "../Button";
import { formatNumber, formatTokens, type ContextFacts } from "../../../../../ui-core/src";

export function ContextRing({ facts, lang, label, stateLabel, offLabel, onOpen }: {
  /** No word for the agent's own occupancy: its amounts are all it says (Studio issue 626). */
  facts: ContextFacts; lang: string; label: string; stateLabel: string | undefined; offLabel: string; onOpen: () => void;
}) {
  const { inputTokens, threshold, state, fill } = facts;
  const describe = (format: (value: number) => string) => {
    const amounts = inputTokens !== undefined && threshold !== undefined
      ? `${format(inputTokens)} / ${threshold === 0 ? offLabel : format(threshold)}` : undefined;
    return `${label}: ${[amounts, stateLabel].filter(Boolean).join(" - ")}`;
  };
  return <Tooltip label={describe(formatTokens)}><Button variant="ghost" icon label={describe(n => formatNumber(n, lang))} onClick={onOpen}>
      <span class="context-ring-motion" data-running={state === "summarizing" ? "" : undefined}>
        <svg class="context-ring" viewBox="0 0 24 24" aria-hidden="true" data-context-state={state}>
          <circle class="context-ring-track" cx="12" cy="12" r="9" />
          {state === "summarizing" ? <circle class="context-ring-activity" cx="12" cy="12" r="9" pathLength="100" />
            : fill === undefined ? null : <circle cx="12" cy="12" r="9" pathLength="100" stroke-dasharray={`${fill} 100`} transform="rotate(-90 12 12)" />}
        </svg>
      </span>
  </Button></Tooltip>;
}

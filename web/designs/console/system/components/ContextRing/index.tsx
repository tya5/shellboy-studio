import { Tooltip } from "../Tooltip";
import { Button } from "../Button";
import { formatNumber, type ContextFacts } from "../../../../../ui-core/src";

export function ContextRing({ facts, lang, label, stateLabel, offLabel, onOpen }: {
  facts: ContextFacts; lang: string; label: string; stateLabel: string; offLabel: string; onOpen: () => void;
}) {
  const { inputTokens, threshold, state, fill } = facts;
  const thousands = (tokens: number) => `${formatNumber(tokens / 1000, lang, { maximumFractionDigits: 3 })} K`;
  const amounts = inputTokens !== undefined && threshold !== undefined
    ? `${thousands(inputTokens)} / ${threshold === 0 ? offLabel : thousands(threshold)}` : undefined;
  const description = `${label}: ${amounts ? `${amounts} - ` : ""}${stateLabel}`;
  return <Tooltip label={description}><Button variant="ghost" icon label={description} onClick={onOpen}>
      <span class="context-ring-motion" data-running={state === "summarizing" ? "" : undefined}>
        <svg class="context-ring" viewBox="0 0 24 24" aria-hidden="true" data-context-state={state}>
          <circle class="context-ring-track" cx="12" cy="12" r="9" />
          {state === "summarizing" ? <circle class="context-ring-activity" cx="12" cy="12" r="9" pathLength="100" />
            : fill === undefined ? null : <circle cx="12" cy="12" r="9" pathLength="100" stroke-dasharray={`${fill} 100`} transform="rotate(-90 12 12)" />}
        </svg>
      </span>
  </Button></Tooltip>;
}

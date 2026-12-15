import { type CountFact } from "../StableValue";
import { describeCount, fullCount } from "../StableValue/spelling";
import { Button } from "../Button";
import { Icon } from "../Icon";
import { Tooltip } from "../Tooltip";
import { StatusMark } from "../StatusMark";

export interface ChildrenChipProps { leading?: boolean; locale?: string; label: string; captions?: { total: (n: string) => string; awaiting: (n: string) => string; running: (n: string) => string }; awaitingLabel: string; runningLabel: string; count: CountFact | undefined; awaiting: CountFact | undefined; running: CountFact | undefined; open: boolean; loading?: boolean; onToggle?: (open: boolean) => void; }
export function ChildrenChip(p: ChildrenChipProps) {
  const label = p.captions ? [describeCount(p.count, p.locale, p.captions.total) ?? p.label,
    describeCount(p.awaiting, p.locale, p.captions.awaiting), describeCount(p.running, p.locale, p.captions.running),
  ].filter(Boolean).join(p.locale === "ja" ? "、" : ", ") : p.label;
  const running = fullCount(p.running, p.locale) ? p.running : undefined;
  const parts = p.loading
    ? <span class="children-chip-spinner" data-child-loading="" aria-hidden="true"><StatusMark status="running" label="" word={false} /></span>
    : <Icon role="thread.children" size="small" />;
  return <Tooltip label={label} className={p.leading ? "children-chip-leading" : undefined}><span class="children-chip" data-urgency={p.awaiting ? "awaiting" : running ? "running" : undefined}>
    {p.onToggle ? <Button variant="ghost" aria-expanded={p.open} aria-label={label} onClick={() => p.onToggle?.(!p.open)}>{parts}</Button>
      : <span class="children-chip-count" role="img" aria-label={label}>{parts}</span>}
  </span></Tooltip>;
}

import { CountValue, type CountFact } from "../StableValue";
import { Button } from "../Button";
import { Icon } from "../Icon";
import { Tooltip } from "../Tooltip";
import { StatusMark } from "../StatusMark";

export interface ChildrenChipProps { locale?: string; label: string; awaitingLabel: string; runningLabel: string; count: CountFact | undefined; awaiting: CountFact | undefined; running: CountFact | undefined; open: boolean; loading?: boolean; onToggle?: (open: boolean) => void; }
export function ChildrenChip(p: ChildrenChipProps) {
  const parts = <>{p.loading ? <span class="children-chip-spinner" data-child-loading="" aria-hidden="true"><StatusMark status="running" label="" word={false} /></span> : <Icon role="thread.children" size="small" />}<CountValue locale={p.locale} fact={p.count} />
    <span class="children-chip-fact">{p.awaiting && <StatusMark status="awaiting" label={p.awaitingLabel} word={false} />}<CountValue locale={p.locale} fact={p.awaiting} /></span>
    <span class="children-chip-fact">{p.running && <StatusMark status="running" label={p.runningLabel} word={false} />}<CountValue locale={p.locale} fact={p.running} /></span></>;
  return <Tooltip label={p.label}><span class="children-chip" data-urgency={p.awaiting ? "awaiting" : p.running ? "running" : undefined}>
    {p.onToggle ? <Button variant="ghost" aria-expanded={p.open} aria-label={p.label} onClick={() => p.onToggle?.(!p.open)}>{parts}</Button>
      : <span class="children-chip-count" role="img" aria-label={p.label}>{parts}</span>}
  </span></Tooltip>;
}

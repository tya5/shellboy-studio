import type { ComponentChildren } from "preact";
import { ListDivider } from "../system/components/ListDivider";

export function PanelSection({ label, count, action, description, resource, partial, loadingLabel, emptyLabel, staleLabel, className, children }: {
  label: string; count?: number; action?: ComponentChildren; description?: string;
  resource?: { value: unknown; loading: boolean; stale: boolean };
  partial?: boolean; loadingLabel: string; emptyLabel: string; staleLabel?: string;
  className?: string; children?: ComponentChildren;
}) {
  const status = resource?.stale ? staleLabel
    : !partial && resource?.value === undefined && resource?.loading ? loadingLabel : undefined;
  return <section class={className}>
    <ListDivider label={label} count={count} action={action} description={description} />
    {status ? <p class="caption muted" role="status">{status}</p> : null}
    {children}
    {!count && !partial && resource?.value !== undefined && !resource.stale ? <p class="caption muted">{emptyLabel}</p> : null}
  </section>;
}

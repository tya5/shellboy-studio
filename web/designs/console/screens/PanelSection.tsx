import type { ComponentChildren, ComponentType } from "preact";
import { ListDivider } from "../system/components/ListDivider";

export function PanelSection({ label, count, action, description, resource, partial, loadingLabel, emptyLabel, unavailableLabel, layout: Layout = "section", children }: {
  label: string; count?: number; action?: ComponentChildren; description?: string;
  resource?: { value: unknown; loading: boolean; stale: boolean; error?: unknown };
  partial?: boolean; loadingLabel: string; emptyLabel: string; unavailableLabel?: string;
  layout?: "section" | ComponentType<{ children: ComponentChildren }>; children?: ComponentChildren;
}) {
  const unavailable = resource?.stale || resource?.error !== undefined;
  const status = !partial && resource?.value === undefined && resource?.loading ? loadingLabel
    : unavailable ? unavailableLabel : undefined;
  return <Layout>
    <ListDivider label={label} count={partial && count !== undefined ? `${count}+` : count} action={action} description={description} />
    {status ? <p class="caption muted" role="status">{status}</p> : null}
    {children}
    {!count && !partial && resource?.value !== undefined && !unavailable ? <p class="caption muted">{emptyLabel}</p> : null}
  </Layout>;
}

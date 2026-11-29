import type { ComponentChildren, ComponentType } from "preact";
import { ListDivider } from "../system/components/ListDivider";

export function PanelSection({ label, count, action, description, resource, disconnected, partial, loadingLabel, emptyLabel, unavailableLabel, refreshFailedLabel, layout: Layout = "section", children }: {
  label: string; count?: number; action?: ComponentChildren; description?: string;
  resource?: { value: unknown; loading: boolean; error?: unknown };
  disconnected?: boolean;
  partial?: boolean; loadingLabel: string; emptyLabel: string; unavailableLabel?: string; refreshFailedLabel?: string;
  layout?: "section" | ComponentType<{ children: ComponentChildren }>; children?: ComponentChildren;
}) {
  const unavailable = disconnected || resource?.error !== undefined;
  const loaded = resource?.value !== undefined;
  const status = !disconnected && !loaded && !partial && resource?.loading ? loadingLabel
    : unavailable ? loaded ? refreshFailedLabel : unavailableLabel : undefined;
  return <Layout>
    <ListDivider label={label} count={partial && count !== undefined ? `${count}+` : count} action={action} description={description} />
    {status ? <p class="caption muted" role="status">{status}</p> : null}
    {children}
    {!count && !partial && loaded ? <p class="caption muted">{emptyLabel}</p> : null}
  </Layout>;
}

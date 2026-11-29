import type { ComponentChildren, ComponentType } from "preact";
import { ListDivider } from "../system/components/ListDivider";

type SectionRead = { value: unknown; loading: boolean; error?: unknown };

export function panelReadStatus(resource: SectionRead | undefined, disconnected?: boolean, partial?: boolean) {
  const loaded = resource?.value !== undefined;
  if (!disconnected && !loaded && !partial && resource?.loading) return "loading";
  if (disconnected || resource?.error !== undefined) return loaded ? "refreshFailed" : "unavailable";
}

export function PanelSection({ label, count, action, description, resource, disconnected, partial, loadingLabel, emptyLabel, unavailableLabel, refreshFailedLabel, layout: Layout = "section", children }: {
  label: string; count?: number; action?: ComponentChildren; description?: string;
  resource?: SectionRead;
  disconnected?: boolean;
  partial?: boolean; loadingLabel: string; emptyLabel: string; unavailableLabel?: string; refreshFailedLabel?: string;
  layout?: "section" | ComponentType<{ children: ComponentChildren }>; children?: ComponentChildren;
}) {
  const loaded = resource?.value !== undefined;
  const readStatus = panelReadStatus(resource, disconnected, partial);
  const status = readStatus === undefined ? undefined : { loading: loadingLabel, unavailable: unavailableLabel, refreshFailed: refreshFailedLabel }[readStatus];
  return <Layout>
    <ListDivider label={label} count={partial && count !== undefined ? `${count}+` : count} action={action} description={description} />
    {status ? <p class="caption muted" role="status">{status}</p> : null}
    {children}
    {!count && !partial && loaded ? <p class="caption muted">{emptyLabel}</p> : null}
  </Layout>;
}

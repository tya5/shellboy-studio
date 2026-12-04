import type { ComponentChildren, Ref } from "preact";
import { Section, SectionBody } from "../system/components/Section";

type SectionRead = { value: unknown; loading: boolean; error?: unknown };

export function panelReadStatus(resource: SectionRead | undefined, disconnected?: boolean, partial?: boolean) {
  const loaded = resource?.value !== undefined;
  if (!disconnected && !loaded && !partial && resource?.loading) return "loading";
  if (disconnected || resource?.error !== undefined) return loaded ? "refreshFailed" : "unavailable";
}

export function PanelSection({ label, count, action, resource, disconnected, partial, loadingLabel, emptyLabel, unavailableLabel, refreshFailedLabel, headingRef, children }: {
  headingRef?: Ref<HTMLHeadingElement>; label: string; count?: number; action?: ComponentChildren;
  resource?: SectionRead;
  disconnected?: boolean;
  partial?: boolean; loadingLabel: string; emptyLabel: ComponentChildren; unavailableLabel?: string; refreshFailedLabel?: string;
  children?: ComponentChildren;
}) {
  const loaded = resource?.value !== undefined;
  const readStatus = panelReadStatus(resource, disconnected, partial);
  const status = readStatus === undefined ? undefined : { loading: loadingLabel, unavailable: unavailableLabel, refreshFailed: refreshFailedLabel }[readStatus];
  return <Section headingRef={headingRef} title={label} count={partial && count !== undefined ? `${count}+` : count} actions={action} compactActions={!!action}>
    <SectionBody>
    {status ? <p class="caption muted" role="status">{status}</p> : null}
    {children}
    {!count && !partial && loaded ? typeof emptyLabel === "string" ? <p class="caption muted">{emptyLabel}</p> : emptyLabel : null}
    </SectionBody>
  </Section>;
}

import { pageContinuationBlock } from "../../../data/src";
import type { Translate } from "../../../ui-core/src/i18n";
import { EmptyState } from "../system/components/EmptyState";
import type { IconRole } from "../system/components/Icon";
import type { ComponentChildren, Ref } from "preact";
import { Section, SectionBody } from "../system/components/Section";

type SectionRead = { value: unknown; loading: boolean; error?: unknown };

export function panelReadStatus(resource: SectionRead | undefined, disconnected?: boolean, partial?: boolean) {
  const loaded = resource?.value !== undefined;
  if (!disconnected && !loaded && !partial && resource?.loading) return "loading";
  if (disconnected || resource?.error !== undefined) return loaded ? "refreshFailed" : "unavailable";
}

export function panelContinuation(t: Translate, page: Parameters<typeof pageContinuationBlock>[0]) {
  const block = pageContinuationBlock(page);
  return { disabled: block !== undefined, disabledReason: block === undefined ? undefined : t(block === "unavailable" ? "common.notReadable" : "common.loadingRows") };
}

export function PanelSection({ label, count, action, resource, disconnected, partial, loadingLabel, emptyAllowed, empty, unavailableLabel, refreshFailedLabel, headingRef, children }: {
  headingRef?: Ref<HTMLHeadingElement>; label: string; count?: number; action?: ComponentChildren;
  resource?: SectionRead;
  disconnected?: boolean;
  partial?: boolean; emptyAllowed?: boolean; loadingLabel: string; empty: { role: Extract<IconRole, `empty.${string}`>; title: string; body?: string }; unavailableLabel?: string; refreshFailedLabel?: string;
  children?: ComponentChildren;
}) {
  const readStatus = panelReadStatus(resource, disconnected, partial);
  const status = readStatus === undefined ? undefined : { loading: loadingLabel, unavailable: unavailableLabel, refreshFailed: refreshFailedLabel }[readStatus];
  return <Section inspectorHeading headingRef={headingRef} title={label} count={partial && count !== undefined ? `${count}+` : count} actions={action} compactActions={!!action}>
    <SectionBody>
    {status ? <p class="caption muted" role="status">{status}</p> : null}
    {children}
    {(emptyAllowed === undefined ? !count && !partial && resource?.value !== undefined : emptyAllowed && !disconnected) ? <EmptyState compact {...empty} /> : null}
    </SectionBody>
  </Section>;
}

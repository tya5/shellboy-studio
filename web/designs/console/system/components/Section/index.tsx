import type { ComponentChildren, ComponentProps, Ref } from "preact";

import { Disclosure } from "../Disclosure";

/** A titled block of one subject, with where its numbers come from. */
export function Section({ settingId, title, count, headingStatus, sub, source, actions, compactActions, headingRef, hideHeading = false, inspectorHeading, disclosure, children }: { settingId?: string; title: string; count?: number | string; headingStatus?: string; sub?: ComponentChildren; source?: ComponentChildren; actions?: ComponentChildren; compactActions?: boolean; headingRef?: Ref<HTMLHeadingElement>; hideHeading?: boolean; inspectorHeading?: boolean; disclosure?: Pick<ComponentProps<typeof Disclosure>, "open" | "onToggle">; children?: ComponentChildren }) {
  return (
    <section class="sect" aria-label={title} data-setting-id={settingId}>
      {disclosure ? <Disclosure {...disclosure} touchTarget data-section-disclosure="" data-inspector-heading={inspectorHeading || undefined}>
        <summary>{title}</summary>
        <div class="sect-disclosure-body">{children}</div>
      </Disclosure> : <>
        {!hideHeading && <div class="sect-head" data-inspector-heading={inspectorHeading || undefined} data-compact-actions={compactActions || undefined}>
          <div class="sect-title">
            <h3 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>{count || headingStatus ? <><span>{title}</span>{count ? <span class="sect-count">{count}</span> : null}{headingStatus ? <span class="sect-heading-status" role="status"><span aria-hidden="true">&middot; </span>{headingStatus}</span> : null}</> : title}</h3>
            {sub ? <div class="muted caption">{sub}</div> : null}
          </div>
          {actions}
        </div>}
        {children}
      </>}
      {source ? <div class="sect-source">{source}</div> : null}
    </section>
  );
}

/** Card body with optional rows supplied using SectionRow. */
export function SectionBody({ children }: { children?: ComponentChildren }) {
  return <div class="sect-body">{children}</div>;
}

export function SectionRow({ children }: { children?: ComponentChildren }) {
  return <div class="sect-row">{children}</div>;
}

import type { ComponentChildren, Ref } from "preact";

import { useContext } from "preact/hooks";
import { PhoneSectionOpener } from "../SectionNav";

/** A titled block of one subject, with where its numbers come from. */
export function Section({ settingId, title, count, sub, source, actions, compactActions, headingRef, sectionOpener, children }: { settingId?: string; title: string; count?: number | string; sub?: ComponentChildren; source?: ComponentChildren; actions?: ComponentChildren; compactActions?: boolean; headingRef?: Ref<HTMLHeadingElement>; sectionOpener?: boolean; children?: ComponentChildren }) {
  const opener = useContext(PhoneSectionOpener);
  const leading = sectionOpener ? opener : null;
  return (
    <section class="sect" aria-label={title} data-setting-id={settingId}>
      <div class={leading ? "sect-head secnav-toolbar" : "sect-head"} data-compact-actions={compactActions || undefined}>
        {leading}<div class="sect-title">
          <h3 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>{count ? <><span>{title}</span><span class="sect-count">{count}</span></> : title}</h3>
          {sub ? <div class="muted caption">{sub}</div> : null}
        </div>
        {actions}
      </div>
      {children}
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

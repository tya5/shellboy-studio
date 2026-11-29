import type { ComponentChildren } from "preact";

/** A titled block of one subject, with where its numbers come from. */
export function Section({ settingId, title, count, sub, source, actions, compactActions, children }: { settingId?: string; title: string; count?: number | string; sub?: ComponentChildren; source?: ComponentChildren; actions?: ComponentChildren; compactActions?: boolean; children?: ComponentChildren }) {
  return (
    <section class="sect" aria-label={title} data-setting-id={settingId}>
      <div class="sect-head" data-compact-actions={compactActions || undefined}>
        <div class="sect-title">
          <h3>{count ? <><span>{title}</span><span class="sect-count">{count}</span></> : title}</h3>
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

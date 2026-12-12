import type { ComponentChildren, ComponentProps } from "preact";
import { Icon } from "../Icon";
import { Section } from "../Section";

export function Inspector({ children }: { children: ComponentChildren }) {
  return <div class="thread-inspector">{children}</div>;
}

export function InspectorGroup({ label, count, headingStatus, actions, disclosure, children }: { label: string; count?: string | number; headingStatus?: string; actions?: ComponentChildren; disclosure?: ComponentProps<typeof Section>["disclosure"]; children: ComponentChildren }) {
  return <Section title={label} count={count} headingStatus={headingStatus} actions={actions} disclosure={disclosure} inspectorHeading>{children == null ? null : <div class="inspector-facts">{children}</div>}</Section>;
}

export function InspectorRow({ id, title, meta, leading, secondary, href, onSelect, onNavigate }: {
  id: string; title: string; meta?: ComponentChildren; leading: ComponentChildren; secondary?: ComponentChildren;
  href?: string; onNavigate?: () => void; onSelect?: (opener: HTMLButtonElement) => void;
}) {
  const content = <><span class="inspector-mark">{leading}</span><span class="inspector-copy"><span class="inspector-title">{title}</span>{meta ? <span class="inspector-meta">{meta}</span> : null}</span>{href || onSelect ? <Icon role="list.openDetail" size="small" /> : null}</>;
  return <div class="inspector-row" data-panel-row-id={id}>
    {href ? <a class="inspector-target" href={href} onClick={e => {
      if (!onNavigate || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      onNavigate();
    }} data-panel-row-trigger>{content}</a>
      : onSelect ? <button class="inspector-target" type="button" data-panel-row-trigger onClick={e => onSelect(e.currentTarget)}>{content}</button>
        : <div class="inspector-target">{content}</div>}
    {secondary ? <span class="inspector-action">{secondary}</span> : null}
  </div>;
}

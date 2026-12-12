import { Fragment, type ComponentChildren } from "preact";
import { useId, useLayoutEffect, useState } from "preact/hooks";
import type { DesignContext } from "../../../ui-core/src";
import type { Translate } from "../../../ui-core/src/i18n";
import type { ConsoleNode, ConsolePart, LayoutApp } from "../../../ui-core/src/layout";
import { LayoutAppHost } from "../screens/LayoutApp";

export type TreeContainer<P extends ConsolePart> = Extract<ConsoleNode<P>, { container: string }>;
export function Region<P extends ConsolePart>({ nodes, render, app, label, t, tabs, activePart, onActivate }: {
  nodes: readonly ConsoleNode<P>[]; render(part: P, visible: boolean): ComponentChildren; app(spec: LayoutApp): ComponentChildren;
  label(part: P): string; t: Translate; activePart?: P; onActivate?(part: P): void; tabs?(node: TreeContainer<P>): ComponentChildren | undefined;
}) {
  const describe = (node: ConsoleNode<P>): string => typeof node === "string" ? label(node)
    : "name" in node ? node.name || t("layout.container") : node.children.map(describe).join(" / ");
  const contains = (node: ConsoleNode<P>, part: P): boolean => node === part
    || typeof node !== "string" && "container" in node && node.children.some(child => contains(child, part));
  const children = (tree: readonly ConsoleNode<P>[], visible = true): ComponentChildren => tree.map((node, index) => <Fragment key={typeof node === "string" ? node : index}>
    {typeof node === "string" ? render(node, visible) : "name" in node ? app(node)
      : node.container === "tabs" ? tabs?.(node) ?? <RegionTabs t={t} labels={node.children.map(describe)}
          target={activePart === undefined ? -1 : node.children.findIndex(child => contains(child, activePart))}
          onSelect={i => { const nodePart = node.children[i]; if (typeof nodePart === "string") onActivate?.(nodePart); }}
          render={(i, active) => children([node.children[i]!], visible && active)} />
      : <div class={`layout-container layout-${node.container}`}>{node.children.map((child, i) => <div class="layout-cell" key={i}>{children([child], visible)}</div>)}</div>}
  </Fragment>);
  return <>{children(nodes)}</>;
}

function RegionTabs({ t, labels, target, onSelect, render }: {
  t: Translate; labels: readonly string[]; target: number; onSelect(index: number): void;
  render(index: number, active: boolean): ComponentChildren;
}) {
  const id = useId();
  const [state, setState] = useState(() => ({ choice: Math.max(target, 0), visited: new Set([Math.max(target, 0)]) }));
  const { choice, visited } = state;
  const reveal = (index: number) => setState(prior => prior.choice === index ? prior : ({ choice: index, visited: new Set([...prior.visited, index]) }));
  useLayoutEffect(() => { if (target >= 0) reveal(target); }, [target]);
  const select = (index: number) => { reveal(index); onSelect(index); };
  const selected = choice < labels.length ? choice : 0;
  return <div class="layout-container layout-tabs">
    <div class="layout-tablist" role="tablist" aria-label={t("layout.container")} onKeyDown={event => {
      if (event.defaultPrevented) return;
      const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(":scope > [role=tab]")];
      const current = tabs.indexOf(event.target as HTMLButtonElement);
      if (current < 0) return;
      const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
        : event.key === "ArrowLeft" ? (current + tabs.length - 1) % tabs.length
        : event.key === "ArrowRight" ? (current + 1) % tabs.length : -1;
      if (next < 0) return;
      event.preventDefault(); select(next); tabs[next]?.focus();
    }}>
      {labels.map((label, i) => <button type="button" role="tab" id={`${id}-tab-${i}`} key={i} aria-controls={`${id}-page-${i}`} aria-selected={i === selected} tabIndex={i === selected ? 0 : -1} onClick={() => select(i)}>{label}</button>)}
    </div>
    {labels.map((_, i) => <div class="layout-cell" key={i} role="tabpanel" id={`${id}-page-${i}`} aria-labelledby={`${id}-tab-${i}`} hidden={selected !== i} tabIndex={0}>{i === selected || visited.has(i) ? render(i, i === selected) : null}</div>)}
  </div>;
}

export function layoutApp(context: DesignContext, spec: LayoutApp) {
  return context.owners?.selected.value ? null : <LayoutAppHost key={`${spec.threadId}:${spec.name}`} context={context} spec={spec} />;
}

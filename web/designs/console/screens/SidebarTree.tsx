import { isImeKeydown } from "../../../ui-core/src";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

export function SidebarTree({ name, busy = false, children }: { name: string; busy?: boolean; children: ComponentChildren }) {
  const root = useRef<HTMLDivElement>(null);
  const current = useRef<string>();
  const items = () => [...(root.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])];
  const setStop = (nodes: HTMLElement[], target?: HTMLElement) => {
    current.current = target?.id;
    for (const node of nodes) node.tabIndex = node === target ? 0 : -1;
  };
  useLayoutEffect(() => {
    const nodes = items();
    const remembered = nodes.find(node => node.id === current.current);
    const currentRow = nodes.find(node => node.hasAttribute("aria-current"));
    const focused = document.activeElement;
    setStop(nodes, remembered ?? (focused instanceof HTMLElement && nodes.includes(focused) ? focused : undefined) ?? currentRow ?? nodes[0]);
  });
  return <div ref={root} role="tree" aria-label={name} aria-busy={busy || undefined} onFocusIn={event => {
    const nodes = items();
    const target = (event.target as HTMLElement).closest<HTMLElement>('[role="treeitem"]');
    if (target && nodes.includes(target)) setStop(nodes, target);
  }} onKeyDown={event => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || isImeKeydown(event)) return;
    const nodes = items();
    const i = nodes.findIndex(node => node === event.target);
    if (i < 0) return;
    const node = nodes[i]!;
    const level = Number(node.getAttribute("aria-level"));
    let target: HTMLElement | undefined;
    switch (event.key) {
      case "ArrowDown": target = nodes[i + 1]; break;
      case "ArrowUp": target = nodes[i - 1]; break;
      case "Home": target = nodes[0]; break;
      case "End": target = nodes.at(-1); break;
      case "ArrowRight": if (node.getAttribute("aria-expanded") === "true" && Number(nodes[i + 1]?.getAttribute("aria-level")) > level) target = nodes[i + 1]; break;
      case "ArrowLeft": target = node.parentElement?.closest<HTMLElement>('[role="treeitem"]') ?? undefined; break;
      default: return;
    }
    event.preventDefault();
    target?.focus();
  }}>{children}</div>;
}

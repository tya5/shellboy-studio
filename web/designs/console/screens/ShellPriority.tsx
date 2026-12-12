import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

const control = 'button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled])';

/** Reserve the first usable row and the chrome ahead of it, not the whole scrollable list. */
export function ShellPriority({children, slots, sidebar = false, hidden = false}: {
  children: ComponentChildren; slots?: ComponentChildren; sidebar?: boolean; hidden?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = host.current;
    if (!root || !slots || hidden) return;
    const required = root.firstElementChild as HTMLElement;
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measure());
    const mutations = new MutationObserver(records => {
      if (records.some(record => !(record.target instanceof Element ? record.target : record.target.parentElement)?.closest(".scroll"))) measure();
    });
    let observed = new Set<Element>();
    function measure() {
      const list = sidebar ? required.querySelector<HTMLElement>(".side-list") : required.querySelector<HTMLElement>(".view");
      const visible = (element: Element) => !!element.getClientRects().length;
      const dock = list?.querySelector<HTMLElement>(".dock");
      const leading = (region: HTMLElement | null | undefined, selector: string) => {
        if (!region) return undefined;
        for (const el of region.querySelectorAll<HTMLElement>(selector)) if (visible(el)) return el;
        return undefined;
      };
      // A collapsed Thread group is itself the leading control until it exposes a row.
      const row = sidebar ? leading(list, "[data-shell-thread-row]") ?? leading(list, '[role="treeitem"],button,[role="status"]')
        ?? required.querySelector<HTMLElement>(".side-controls")
        : dock ? leading(list?.querySelector<HTMLElement>(".scroll"), control)
          : leading(list, control) ?? leading(list, "h1,h2,[role=status]");
      const search = sidebar ? required.querySelector<HTMLElement>(".side-controls") : !dock ? leading(list, "[data-shell-route-search]") : undefined;
      const status = sidebar ? null : required.querySelector<HTMLElement>(".status");
      const fixed = dock ? [...dock.parentElement!.children].filter(el => el === dock || el.matches(".conversation-status,.conversation-stop-note,.compact-panel-footer")) : [];
      const height = (el: Element) => el.getBoundingClientRect().height;
      const extent = (element: Element, region: HTMLElement) => {
        let y = element.getBoundingClientRect().bottom - region.getBoundingClientRect().top;
        for (let parent = element.parentElement; parent; parent = parent.parentElement) {
          y += parent.scrollTop;
          if (parent === region) break;
        }
        return Math.max(0, y);
      };
      const minimum = (dock ? (row ? height(row) : 0) : Math.max(row ? extent(row, required) : 0, search ? extent(search, required) : 0))
        + fixed.reduce((sum, element) => sum + height(element), 0) + (status ? height(status) : 0);
      const reservation = Math.ceil(minimum);
      root!.style.setProperty("--shell-required-space", `${reservation}px`);
      root!.toggleAttribute("data-shell-overflow", reservation >= root!.clientHeight);
      const next = new Set<Element>([root!, ...required.children, ...(row ? [row] : []), ...(search ? [search] : []), ...fixed]);
      if (sidebar) for (const child of list?.parentElement?.children ?? []) if (child !== list) next.add(child);
      for (const element of observed) if (!next.has(element)) observer.unobserve(element);
      for (const element of next) if (!observed.has(element)) observer.observe(element);
      observed = next;
    }
    mutations.observe(required, {childList: true, subtree: true, characterData: true});
    measure();
    return () => { observer.disconnect(); mutations.disconnect(); root.style.removeProperty("--shell-required-space"); root.removeAttribute("data-shell-overflow"); };
  }, [!!slots, hidden, sidebar]);
  return <div ref={host} class="shell-priority">
    {sidebar ? children : <div class="shell-required">{children}</div>}
    {slots ? <div class="shell-app-slots" hidden={hidden}>{slots}</div> : null}
  </div>;
}

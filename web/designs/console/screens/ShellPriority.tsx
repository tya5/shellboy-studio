import type { ComponentChildren } from "preact";
import { useCallback, useLayoutEffect, useRef } from "preact/hooks";
import { ShellExtentContext, type ShellExtent } from "../system/shell-extent";

export function ShellPriority({children, slots, sidebar = false, hidden = false}: {
  children: ComponentChildren; slots?: ComponentChildren; sidebar?: boolean; hidden?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const parts = useRef(new Map<HTMLElement, ShellExtent>());
  const observer = useRef<ResizeObserver>();
  const publish = useCallback(() => {
    const root = host.current;
    if (!root) return;
    const top = root.getBoundingClientRect().top;
    let leading = 0;
    let blocks = 0;
    for (const [element, kind] of parts.current) {
      if (!element.getClientRects().length) continue;
      const box = element.getBoundingClientRect();
      if (kind === "block") blocks += box.height;
      else {
        // Measure in the host's layout, not at the reader's current scroll offset.
        let bottom = box.bottom - top;
        for (let parent = element.parentElement; parent; parent = parent.parentElement) {
          bottom += parent.scrollTop;
          if (parent === root) break;
        }
        leading = Math.max(leading, bottom);
      }
    }
    const extent = Math.ceil(leading + blocks);
    root.style.setProperty("--shell-required-space", `${extent}px`);
    root.toggleAttribute("data-shell-overflow", extent >= root.clientHeight);
  }, []);
  const register = useCallback((element: HTMLElement, kind: ShellExtent, present: boolean) => {
    if (present) {
      parts.current.set(element, kind);
      observer.current?.observe(element, {box: "border-box"});
    } else {
      observer.current?.unobserve(element);
      parts.current.delete(element);
    }
    if (observer.current) publish();
  }, [publish]);
  const active = !!slots && !hidden;
  useLayoutEffect(() => {
    const root = host.current;
    if (!root || !active || typeof ResizeObserver === "undefined") return;
    const resize = new ResizeObserver(publish);
    observer.current = resize;
    resize.observe(root);
    for (const element of parts.current.keys()) resize.observe(element, {box: "border-box"});
    publish();
    return () => {
      resize.disconnect();
      observer.current = undefined;
      root.style.removeProperty("--shell-required-space");
      root.removeAttribute("data-shell-overflow");
    };
  }, [active, publish]);
  return <div ref={host} class="shell-priority">
    <ShellExtentContext.Provider value={active ? register : undefined}>
      {sidebar ? children : <div class="shell-required">{children}</div>}
    </ShellExtentContext.Provider>
    {slots ? <div class="shell-app-slots" hidden={hidden}>{slots}</div> : null}
  </div>;
}

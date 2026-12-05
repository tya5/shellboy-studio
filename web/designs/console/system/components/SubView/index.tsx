import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { SectionNav, type SectionDisclosure, type SectionNavItem } from "../SectionNav";

/**
 * A view with a second-level menu: section list beside one pane. The pane is keyed by section,
 * so switching starts it at the top; state that must survive a switch belongs in ui-core.
 */
export function SubView({ title, items, children, groupedNav, searchLabel, onSearchResult, disclosure }: { title: string; items: SectionNavItem[]; children: ComponentChildren; groupedNav?: boolean; searchLabel?: string; onSearchResult?: (id: string) => boolean; disclosure?: SectionDisclosure }) {
  const pane = useRef<HTMLDivElement>(null);
  const [result, setResult] = useState<{ id: string }>();
  const section = items.find((item) => item.current)?.key;
  useEffect(() => {
    if (!result) return;
    const label = [...(pane.current?.querySelectorAll("[data-setting-id]") ?? [])].find((node) => node.getAttribute("data-setting-id") === result.id);
    if (!label) return;
    label.setAttribute("data-highlighted", "");
    label.scrollIntoView?.({ block: "nearest" });
    const clear = () => label.removeAttribute("data-highlighted");
    const timeout = setTimeout(clear, 2000);
    return () => { clearTimeout(timeout); clear(); };
  }, [result, section]);
  return (
    <div class="subview">
      <div class="subview-nav">
        <SectionNav disclosure={disclosure} title={title} items={items} grouped={groupedNav} searchLabel={searchLabel} onResult={(id) => { setResult(id && !onSearchResult?.(id) ? { id } : undefined); }} />
      </div>
      <div class="subview-main" key={section} ref={pane}>
        {children}
      </div>
    </div>
  );
}

import type { ViewName } from "../../../../../ui-core/src";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { PhoneSectionOpener, SectionNav, type SectionNavItem } from "../SectionNav";

/**
 * A view with a second-level menu: section list beside one pane. The pane is keyed by section,
 * so switching starts it at the top; state that must survive a switch belongs in ui-core.
 */
export function SubView({ view, title, items, children, phoneToolbarAtEdge, groupedNav, searchLabel, onSearchResult }: { view: ViewName; title: string; items: SectionNavItem[]; children: ComponentChildren; phoneToolbarAtEdge?: boolean; groupedNav?: boolean; searchLabel?: string; onSearchResult?: (id: string) => boolean }) {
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
      <SectionNav view={view} title={title} items={items} grouped={groupedNav} searchLabel={searchLabel} onResult={(id) => { setResult(id && !onSearchResult?.(id) ? { id } : undefined); }}>
        {({ sidebar, phoneOpener }) => <>
          {sidebar}
          <div class="subview-main" data-phone-toolbar-at-edge={phoneToolbarAtEdge && phoneOpener ? "" : undefined} key={section} ref={pane}>
            <PhoneSectionOpener.Provider value={phoneOpener}>{children}</PhoneSectionOpener.Provider>
          </div>
        </>}
      </SectionNav>
    </div>
  );
}

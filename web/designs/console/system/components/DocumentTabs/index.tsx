import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { StatusMark } from "../StatusMark";
import { TooltipBubble, truncatedText, useTooltip } from "../Tooltip";

export type DocumentTab = { id: string; name: string; description?: string; mark?: "running" | "awaiting" | "error"; deleted?: boolean };

function Face({ tab, current, panel, identify, select, end }: { tab: DocumentTab; current: boolean; panel: string;
  identify: (id: string) => string; select(id: string): void; end?: ComponentChildren }) {
  const tip = useTooltip({ measure: truncatedText });
  const label = tab.description ? `${tab.name}, ${tab.description}` : tab.name;
  return <div class="document-tab" data-selected={current}>
    <button type="button" {...tip.handlers} role="tab" aria-selected={current} aria-controls={current ? panel : undefined}
      aria-label={label} aria-disabled={tab.deleted || undefined} tabIndex={current ? 0 : -1} id={identify(tab.id)} onClick={() => { if (!tab.deleted) select(tab.id); }}>
      <span data-truncatable="">{tab.name}</span>
    </button>
    <span class="document-tab-weight" aria-hidden="true">{tab.name}</span>
    <span class="document-tab-end">
      {tab.mark && <span class="document-tab-mark" aria-hidden="true"><StatusMark status={tab.mark} label={tab.description ?? ""} word={false} /></span>}
      {end}
    </span>
    <TooltipBubble {...tip.bubble} />
  </div>;
}

export function DocumentTabs({ tabs, selected, label, panel, identify, select, trailing, end, close, focus }: { tabs: readonly DocumentTab[]; selected: string;
  label: string; panel: string; identify(id: string): string; select(id: string): void; trailing?: ComponentChildren; end?(tab: DocumentTab): ComponentChildren; close?(id: string): void; focus?(id: string): void }) {
  const lane = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = lane.current;
    if (!list) return;
    const reveal = () => {
      const active = list.querySelector<HTMLElement>("[data-selected=true]");
      if (!active) return;
      const row = list.getBoundingClientRect(), face = active.getBoundingClientRect();
      if (face.left < row.left) list.scrollLeft += face.left - row.left;
      else if (face.right > row.right) list.scrollLeft += face.right - row.right;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    for (const face of list.children) observer.observe(face);
    return () => observer.disconnect();
  }, [selected, tabs]);
  return <div class="document-tabs">
    <div class="document-tab-lane" ref={lane} role="tablist" aria-label={label} onKeyDown={event => {
      if (event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey ||
          !(event.target instanceof HTMLElement) || event.target.getAttribute("role") !== "tab") return;
      if (event.key === "Delete") { event.preventDefault(); close?.(selected); return; }
      const available = tabs.filter(tab => !tab.deleted);
      if (!available.length) return;
      const current = tabs.findIndex(tab => tab.id === selected);
      const step = event.key === "ArrowLeft" ? -1 : 1;
      const target = event.key === "Home" ? available[0]
        : event.key === "End" ? available.at(-1)
        : event.key === "ArrowLeft" || event.key === "ArrowRight"
          ? tabs.map((_, n) => tabs[(current + step * (n+1) + tabs.length) % tabs.length]!).find(tab => !tab.deleted)
          : undefined;
      if (!target) return;
      event.preventDefault();
      select(target.id);
      focus?.(target.id);
    }}>
      {tabs.map(tab => <Face key={tab.id} tab={tab} current={tab.id === selected} panel={panel} identify={identify} select={select} end={end?.(tab)} />)}
    </div>
    {trailing}
  </div>;
}

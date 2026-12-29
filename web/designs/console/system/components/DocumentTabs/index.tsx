import { Button, IconButton } from "../Button";
import { DetailActionMenu } from "../DetailActionMenu";
import { MenuSurface, type MenuEntry } from "../Menu";
import { revealDocumentTab } from "../../owned-scrollport";
import type { ComponentChildren, JSX } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { StatusMark } from "../StatusMark";
import { TooltipBubble, truncatedText, useTooltip } from "../Tooltip";

export type DocumentTab = { id: string; name: string; description?: string; mark?: "running" | "awaiting" | "error"; deleted?: boolean };

const modifiedKey = (event: JSX.TargetedKeyboardEvent<HTMLElement>) =>
  event.isComposing || event.keyCode === 229 || document.activeElement?.closest("[data-overlay-root], [data-overlay-slot], dialog[open]") != null || event.altKey || event.ctrlKey || event.metaKey;

function Face({ tab, current, panel, identify, select, close, end }: { tab: DocumentTab; current: boolean; panel: string;
  identify: (id: string) => string; select(id: string): void; close(id: string): void; end?: ComponentChildren }) {
  const tip = useTooltip({ measure: truncatedText });
  const label = tab.description ? `${tab.name}, ${tab.description}` : tab.name;
  return <div class="document-tab" data-selected={current}>
    <button type="button" {...tip.handlers} role="tab" data-conversation-tab={tab.id} aria-selected={current} aria-controls={current ? panel : undefined}
      aria-label={label} aria-disabled={tab.deleted || undefined} tabIndex={current ? 0 : -1} id={identify(tab.id)} onKeyDown={event => {
        if (event.key !== "Delete" || modifiedKey(event)) return;
        event.preventDefault();
        close(tab.id);
      }} onClick={() => { if (!tab.deleted) select(tab.id); }}>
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

export function DocumentTabs({ tabs, selected, label, panel, identify, select, close, focus, closeLabel, rowMenuLabel, closeName, rowEntries, currentStrip }: { tabs: readonly DocumentTab[]; selected: string;
  label: string; panel: string; identify(id: string): string; select(id: string): void; close(id: string): void; focus(id: string): void; closeLabel: string; rowMenuLabel: string; closeName(name: string): string; rowEntries?(id: string): MenuEntry[]; currentStrip?: boolean }) {
  const lane = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const [list, setList] = useState(false);
  const closeTab = (id: string) => { setList(false); close(id); };
  useLayoutEffect(() => {
    const list = lane.current;
    if (!list) return;
    const reveal = () => {
      const active = list.querySelector<HTMLElement>("[data-selected=true]");
      if (active) revealDocumentTab(list, active);
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    for (const face of list.children) observer.observe(face);
    return () => observer.disconnect();
  }, [selected, tabs]);
  return <div class="document-tabs" data-current-strip={currentStrip}>
    <div class="document-tab-lane" ref={lane} role="tablist" aria-current={currentStrip || undefined} data-document-tab-lane aria-label={label} onKeyDown={event => {
      if (modifiedKey(event) ||
          !(event.target instanceof HTMLElement) || event.target.getAttribute("role") !== "tab") return;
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
      focus(target.id);
    }}>
      {tabs.map(tab => <Face key={tab.id} tab={tab} current={tab.id === selected} panel={panel} identify={identify} select={select} close={closeTab} end={<IconButton class="document-tab-close" glyph="tab.close" label={closeName(tab.name)} onClick={() => closeTab(tab.id)} />} />)}
    </div>
    <IconButton class="document-tab-list" glyph="document.openTabs" buttonRef={anchor} label={label} aria-haspopup="dialog" aria-expanded={list} onClick={() => setList(!list)} />
    <MenuSurface open={list} anchor={anchor.current} onClose={() => setList(false)} className="document-tab-popover" dialogLabel={label} focusOnOpen>
      {list && tabs.map(tab => <div class="document-tab-list-row" key={tab.id}>
        <Button class="document-tab-option" variant="plain" state={tab.deleted ? { kind: "unavailable" } : undefined} aria-current={tab.id === selected || undefined}
          label={tab.description ? `${tab.name}, ${tab.description}` : tab.name} onClick={() => { select(tab.id); setList(false); focus(tab.id); }}><span class="document-tab-option-label">{tab.name}</span></Button>
        <DetailActionMenu label={rowMenuLabel} entries={[...(rowEntries?.(tab.id) ?? []), { key: "close", icon: "tab.close", label: closeLabel, onSelect: () => closeTab(tab.id) }]} />
      </div>)}
    </MenuSurface>
  </div>;
}

export function DocumentTabPanel({ id, label, children }: { id?: string; label?: string; children: ComponentChildren }) {
  return <div class="conversation-tab-content" id={id} role={label ? "tabpanel" : undefined} aria-labelledby={label}>{children}</div>;
}

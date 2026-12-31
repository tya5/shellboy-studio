import { hasKeyboardLayer } from "../OverlayHost";
import { Button, IconButton } from "../Button";
import { DetailActionMenu } from "../DetailActionMenu";
import { MenuSurface, type MenuEntry } from "../Menu";
import { revealDocumentTab } from "../../owned-scrollport";
import type { ComponentChildren, JSX } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { StatusMark } from "../StatusMark";
import { Icon } from "../Icon";
import { TooltipBubble, truncatedText, useTooltip } from "../Tooltip";

/** `app`: the document is an App; its mark is the grid, in the error colour while `mark` is `error`. */
export type DocumentTab = { id: string; name: string; description?: string; mark?: "running" | "awaiting" | "error"; deleted?: boolean; app?: boolean };

const modifiedKey = (event: JSX.TargetedKeyboardEvent<HTMLElement>) =>
  event.isComposing || event.keyCode === 229 || hasKeyboardLayer(document) || event.altKey || event.ctrlKey || event.metaKey;

function Face({ tab, current, panel, identify, select, close, end, dragging }: { dragging: boolean; tab: DocumentTab; current: boolean; panel: string;
  identify: (id: string) => string; select(id: string): void; close(id: string): void; end?: ComponentChildren }) {
  const tip = useTooltip({ measure: truncatedText });
  const label = tab.description ? `${tab.name}, ${tab.description}` : tab.name;
  return <div class="document-tab" data-selected={current} data-drag-origin={dragging || undefined}>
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
      {tab.app ? <span class="document-tab-mark" data-error={tab.mark === "error" || undefined} aria-hidden="true"><Icon role="nav.apps" size="small" /></span>
        : tab.mark && <span class="document-tab-mark" aria-hidden="true"><StatusMark status={tab.mark} label={tab.description ?? ""} word={false} /></span>}
      {end}
    </span>
    <TooltipBubble {...tip.bubble} />
  </div>;
}

/** Every open document as a row with its own menu, hung from `anchor`: this component's list button, or a phone header's menu. */
export function DocumentTabList({ open, anchor, onClose, tabs, selected, label, select, close, focus, closeLabel, rowMenuLabel, rowEntries }: { open: boolean; anchor: HTMLElement | null; onClose(): void;
  tabs: readonly DocumentTab[]; selected: string; label: string; select(id: string): void; close(id: string): void; focus(id: string): void; closeLabel: string; rowMenuLabel: string;
  rowEntries?: ((id: string, dismiss: () => void) => MenuEntry[]) | undefined }) {
  return <MenuSurface open={open} anchor={anchor} onClose={onClose} className="document-tab-popover" dialogLabel={label} focusOnOpen>
    {open && tabs.map(tab => <div class="document-tab-list-row" key={tab.id}>
      <Button class="document-tab-option" variant="plain" state={tab.deleted ? { kind: "unavailable" } : undefined} aria-current={tab.id === selected || undefined}
        label={tab.description ? `${tab.name}, ${tab.description}` : tab.name} onClick={() => { select(tab.id); onClose(); focus(tab.id); }}><span class="document-tab-option-label">{tab.name}</span></Button>
      <DetailActionMenu label={rowMenuLabel} entries={[...(rowEntries?.(tab.id, onClose) ?? []), { key: "close", icon: "tab.close", label: closeLabel, onSelect: () => { onClose(); close(tab.id); } }]} />
    </div>)}
  </MenuSurface>;
}

export function DocumentTabs({ tabs, selected, label, panel, identify, select, close, focus, closeLabel, rowMenuLabel, closeName, rowEntries, currentStrip, draggedTab }: { tabs: readonly DocumentTab[]; selected: string;
  label: string; panel: string; identify(id: string): string; select(id: string): void; close(id: string): void; focus(id: string): void; closeLabel: string; rowMenuLabel: string; closeName(name: string): string; rowEntries?(id: string, dismiss: () => void): MenuEntry[]; currentStrip?: boolean; draggedTab?: string }) {
  const lane = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const [list, setList] = useState(false);
  const order = JSON.stringify(tabs.map(tab => tab.id));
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
  }, [selected, order]);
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
      {tabs.map(tab => <Face key={tab.id} tab={tab} dragging={tab.id === draggedTab} current={tab.id === selected} panel={panel} identify={identify} select={select} close={closeTab} end={<IconButton class="document-tab-close" glyph="tab.close" label={closeName(tab.name)} onClick={() => closeTab(tab.id)} />} />)}
    </div>
    <IconButton class="document-tab-list" glyph="document.openTabs" buttonRef={anchor} label={label} aria-haspopup="dialog" aria-expanded={list} onClick={() => setList(!list)} />
    <DocumentTabList open={list} anchor={anchor.current} onClose={() => setList(false)} tabs={tabs} selected={selected} label={label} select={select} close={close} focus={focus}
      closeLabel={closeLabel} rowMenuLabel={rowMenuLabel} rowEntries={rowEntries} />
  </div>;
}

/** `owns`: the id of content drawn outside the panel's tree that belongs to it, such as an App's frame. */
export function DocumentTabPanel({ id, label, owns, children }: { id?: string; label?: string; owns?: string | undefined; children: ComponentChildren }) {
  return <div class="conversation-tab-content" id={id} role={label ? "tabpanel" : undefined} aria-labelledby={label} aria-owns={owns}>{children}</div>;
}

/** Face edges, not the tab grid cells, enclose the painted gap. */
export function documentTabGap(lane: HTMLElement, source: string, x: number) {
  const rail = lane.parentElement!.getBoundingClientRect(), clip = lane.getBoundingClientRect();
  const faces = [...lane.querySelectorAll<HTMLElement>(".document-tab")].map(face => {
    const rect = face.getBoundingClientRect(), style = getComputedStyle(face, "::before");
    const inset = parseFloat(style.right);
    return { inset, id: face.querySelector<HTMLElement>("[data-conversation-tab]")!.dataset.conversationTab!,
      left: rect.left + parseFloat(style.left), right: rect.right - inset, top: rect.top + parseFloat(style.top) };
  });
  const first = faces[0], last = faces.at(-1);
  if (!first || !last) return;
  const order = faces.findIndex(face => x < (face.left + face.right) / 2);
  const next = faces[order], previous = order < 0 ? last : faces[order - 1];
  if (next?.id === source || previous?.id === source) return;
  const neighbour = previous ?? next;
  if (!neighbour) return;
  const gap = faces[1] ? faces[1].left - first.right : 2 * last.inset;
  const center = next && previous ? (next.left + previous.right) / 2 : next ? next.left - gap / 2 : last.right + gap / 2;
  if (center < clip.left || center >= clip.right) return;
  return { target: neighbour.id, side: previous ? "after" as const : "before" as const,
    box: { left: center, top: first.top, width: 0, height: rail.bottom - 1 - first.top } };
}

export function documentTabBody(pane: HTMLElement, hit: Element | null) {
  if (hit?.closest(".conversation-tab-content")?.parentElement !== pane) return;
  // The tab panel uses display: contents; the surrounding surface supplies its box.
  const { left, width, right, bottom, top: paneTop } = pane.getBoundingClientRect();
  const top = pane.querySelector(":scope > .document-tabs")?.getBoundingClientRect().bottom ?? paneTop;
  return { left, width, right, bottom, top, height: bottom - top };
}

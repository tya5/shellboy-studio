import { type ComponentChildren, type RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ReadonlySignal } from "@preact/signals-core";
import type { Translate } from "../../../ui-core/src/i18n";
import type { RightPanelDetail, RightPanelTab } from "../../../ui-core/src/model";
import { Button } from "../system/components/Button";
import { Icon } from "../system/components/Icon";
import { PanelTabs, type PanelTabItem } from "../system/components/PanelTabs";
import type { ConsoleLayout, LayoutApp } from "../../../ui-core/src/layout";
import { Region } from "../layout/region";
import { canRestorePanelFocus, panelPage, transitionSidePanel, type PanelFocusTarget, type SidePanelIntent } from "./side-panel-state";
import { ShellFooter, ShellToggle } from "../system/components/ShellToggle";

export function panelFocusReturn(opener?: HTMLElement | null): (() => boolean) | undefined {
  if (!opener) return;
  return () => {
    if (!opener.isConnected || opener.closest("[hidden]")) return false;
    opener.focus();
    return opener.ownerDocument.activeElement === opener;
  };
}

export function SidePanelBack({ t, tabLabel, onBack }: { t: Translate; tabLabel: string; onBack: () => void }) {
  const backRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (backRef.current?.offsetParent) backRef.current.focus(); }, []);
  return <Button buttonRef={backRef} variant="ghost" aria-label={t("panel.backToTab", { tab: tabLabel })} data-panel-back onClick={onBack}><Icon role="panel.back" size="small" /><span data-icon-label="">{tabLabel}</span></Button>;
}

export function SidePanelBinding({ root, t, tabs, selected, tab, detailInput, panelCollapsed, phone, onSheetActiveLabel,
  onSelect, onCloseDetail, onToggle, renderList, renderDetail, layout, layoutTab, onLayoutTab, renderApp, appsAvailable }: {
  root: RefObject<HTMLElement>; t: Translate; tabs: readonly PanelTabItem[]; selected: RightPanelTab;
  tab: ReadonlySignal<RightPanelTab>; detailInput: ReadonlySignal<RightPanelDetail | undefined>;
  panelCollapsed: boolean; phone?: boolean; onSheetActiveLabel?: (label: string | undefined) => void;
  onSelect: (tab: RightPanelTab) => void; onCloseDetail: () => void; onToggle: () => void;
  layout?: ConsoleLayout["rightSidebar"];
  layoutTab?: string;
  onLayoutTab?: (id: string) => void;
  appsAvailable?: boolean;
  renderApp?: (app: LayoutApp) => ComponentChildren;
  renderList: (id: string, visible: boolean) => ComponentChildren;
  renderDetail: (tab: PanelTabItem, detail: RightPanelDetail, close: () => void) => ComponentChildren;
}) {
  const detail = detailInput.value;
  useEffect(() => {
    if (panelCollapsed || !detail) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && event.target instanceof Node && root.current?.contains(event.target)) {
        event.preventDefault(); closeDetail();
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [detail, panelCollapsed, tab, detailInput]);
  const focusAfterBack = useRef<PanelFocusTarget & { restore?: () => boolean }>();
  useLayoutEffect(() => {
    const focus = focusAfterBack.current;
    focusAfterBack.current = undefined;
    if (focus && canRestorePanelFocus(focus, tab.peek(), detailInput.peek(), panelCollapsed)) {
      const row = focus.rowId && [...root.current?.querySelectorAll<HTMLElement>('[data-panel-row-id]') ?? []]
        .find(candidate => candidate.dataset.panelRowId === focus.rowId);
      if (row && panelFocusReturn(row.querySelector<HTMLElement>('[data-panel-row-trigger]'))?.()) return;
      if (focus.restore?.()) return;
      root.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
    }
  }, [detail, panelCollapsed, tab, detailInput]);
  const dispatchPanel = (intent: SidePanelIntent) => {
    const target = detailInput.peek();
    const effect = transitionSidePanel(intent, tab.peek(), target, !!phone);
    if (effect.kind === "select") {
      onSelect(effect.tab);
    } else {
      focusAfterBack.current = { ...effect.focus, restore: effect.focus.rowId ? undefined : target?.opener };
      onCloseDetail();
    }
  };
  const closeDetail = () => dispatchPanel({ type: "back" });
  const select = (id: string) => dispatchPanel({ type: "select", tab: id as RightPanelTab });
  const partId = (part: "activity" | "decisions" | "outputs" | "thread") => part === "activity" ? "work" : part;
  const nodes = layout ?? [{ container: "tabs", children: tabs.map(item => item.id === "work" ? "activity" as const : item.id as "decisions" | "outputs" | "thread") }];
  const tabItem = (part: "activity" | "decisions" | "outputs" | "thread") => tabs.find(item => item.id === partId(part))!;
  const stock = nodes.length === 1 && typeof nodes[0] !== "string" && "container" in nodes[0]! && nodes[0].container === "tabs" && nodes[0].children.every(child => typeof child === "string");
  const body = <Region nodes={nodes} label={t("panel.title")} describe={tabItem} exposed={!panelCollapsed}
    appAvailable={appsAvailable} app={spec => renderApp?.(spec)}
    owner={{ placement: phone ? "sheet" : "dock", collapsed: panelCollapsed,
      onSheetActiveLabel: stock ? onSheetActiveLabel : undefined,
      selected: branches => branches.find(branch => branch.item.id === layoutTab)?.item.id
        ?? branches.find(branch => branch.parts.some(part => partId(part) === selected))?.item.id,
      select: branch => {
        const part = branch.parts[0];
        if (part) select(partId(part));
        else onLayoutTab?.(branch.item.id);
      },
    }} render={(part, visible) => {
      const item = tabItem(part);
      const { drilledIn } = panelPage(item.id, selected, detail, !visible);
      return <InspectorLeaf visible={visible} drilledIn={drilledIn}
        list={exposed => renderList(item.id, exposed)} detail={drilledIn && detail ? renderDetail(item, detail, closeDetail) : null} />;
    }} />;
  return <aside id="conversation-right-panel" ref={root} class={`details${panelCollapsed ? " details-collapsed" : ""}`} aria-label={t("panel.title")} data-panel-root="" data-phone-panel={phone || undefined} data-panel-rail={panelCollapsed ? "" : undefined}>
    {panelCollapsed && <PanelTabs label={t("panel.title")} items={tabs} selected={selected} rail onSelect={select} />}
    <div class="inspector-region" data-stock={stock || undefined} hidden={panelCollapsed}>{body}</div>
    {!phone ? <ShellFooter side="right"><ShellToggle panel expanded={!panelCollapsed} label={t(panelCollapsed ? "panel.expand" : "panel.collapse")} onClick={onToggle} /></ShellFooter> : null}
  </aside>;
}

// All inspector placements retain the list while a detail owns the visible page.
function InspectorLeaf({ visible, drilledIn, list, detail }: {
  visible: boolean; drilledIn: boolean; list(visible: boolean): ComponentChildren; detail: ComponentChildren;
}) {
  const [visited, setVisited] = useState(visible);
  useLayoutEffect(() => { if (visible) setVisited(true); }, [visible]);
  return <>
    <div class="panel-list-frame" hidden={drilledIn}>{visible || visited ? list(visible && !drilledIn) : null}</div>
    {drilledIn ? detail : null}
  </>;
}

import { type ComponentChildren, type RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ReadonlySignal } from "@preact/signals-core";
import type { Translate } from "../../../ui-core/src/i18n";
import type { RightPanelDetail, RightPanelTab } from "../../../ui-core/src/model";
import { PanelBack, SectionPages } from "../system/section/navigation";
import { PanelTabs, type PanelTabItem } from "../system/components/PanelTabs";
import type { ConsoleLayout, LayoutApp } from "../../../ui-core/src/layout";
import { Region } from "../layout/region";
import { HeadingLevel } from "../system/heading-level";
import { canRestorePanelFocus, panelPage, transitionSidePanel, type PanelFocusTarget, type SidePanelIntent } from "./side-panel-state";

export function panelFocusReturn(opener?: HTMLElement | null): (() => boolean) | undefined {
  if (!opener) return;
  return () => {
    if (!opener.isConnected || opener.closest("[hidden]")) return false;
    opener.focus();
    return opener.ownerDocument.activeElement === opener;
  };
}

/** `arrived` is false when Back joins a page the person is already on (a width change): the focus stays where it is. */
export function SidePanelBack({ t, tabLabel, onBack, arrived = true }: { t: Translate; tabLabel: string; onBack: () => void; arrived?: boolean }) {
  const backRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (arrived && backRef.current?.offsetParent) backRef.current.focus(); }, []);
  return <PanelBack t={t} tabLabel={tabLabel} onBack={onBack} buttonRef={backRef} />;
}

export function SidePanelBinding({ root, t, tabs, selected, tab, detailInput, panelCollapsed, phone, onSheetActiveLabel,
  onSelect, onCloseDetail, forYouHeading, opening, exposed = true, renderList, renderDetail, layout, contentKey, layoutTab, onLayoutTab, renderApp, appsAvailable }: {
  root: RefObject<HTMLElement>; t: Translate; tabs: readonly PanelTabItem[]; selected: RightPanelTab;
  tab: ReadonlySignal<RightPanelTab>; detailInput: ReadonlySignal<RightPanelDetail | undefined>;
  opening?: boolean; exposed?: boolean; panelCollapsed: boolean; phone?: boolean; onSheetActiveLabel?: (label: string | undefined) => void;
  forYouHeading?: RefObject<HTMLHeadingElement>;
  onSelect: (tab: RightPanelTab) => void; onCloseDetail: () => void;
  layout?: ConsoleLayout["rightSidebar"];
  contentKey?: string;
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
  const focusAfterBack = useRef<PanelFocusTarget & { restore?: () => boolean; question?: boolean }>();
  useLayoutEffect(() => {
    const focus = focusAfterBack.current;
    focusAfterBack.current = undefined;
    if (focus && canRestorePanelFocus(focus, tab.peek(), detailInput.peek(), panelCollapsed)) {
      const row = focus.rowId && [...root.current?.querySelectorAll<HTMLElement>('[data-panel-row-id]') ?? []]
        .find(candidate => candidate.dataset.panelRowId === focus.rowId);
      if (row && panelFocusReturn(row.querySelector<HTMLElement>('[data-panel-row-trigger]'))?.()) return;
      if (focus.restore?.()) return;
      if (focus.question && panelFocusReturn(forYouHeading?.current)?.()) return;
      root.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
    }
  }, [detail, panelCollapsed, tab, detailInput]);
  const dispatchPanel = (intent: SidePanelIntent) => {
    const target = detailInput.peek();
    const effect = transitionSidePanel(intent, tab.peek(), target, !!phone);
    if (effect.kind === "select") {
      onSelect(effect.tab);
    } else {
      focusAfterBack.current = { ...effect.focus, restore: effect.focus.rowId ? undefined : target?.opener, question: target?.kind === "human-question" };
      onCloseDetail();
    }
  };
  const closeDetail = () => dispatchPanel({ type: "back" });
  const select = (id: string) => dispatchPanel({ type: "select", tab: id as RightPanelTab });
  const partId = (part: "activity" | "decisions" | "outputs" | "thread") => part === "activity" ? "work" : part;
  const nodes = layout ?? [{ container: "tabs", children: tabs.map(item => item.id === "work" ? "activity" as const : item.id as "decisions" | "outputs" | "thread") }];
  const tabItem = (part: "activity" | "decisions" | "outputs" | "thread") => tabs.find(item => item.id === partId(part))!;
  const stock = nodes.length === 1 && typeof nodes[0] !== "string" && "container" in nodes[0]! && nodes[0].container === "tabs" && nodes[0].children.every(child => typeof child === "string");
  // Panels held by one tab group, however wrapped, fill the sidebar and the tab page scrolls; two or more blocks are a stack (Studio issue 733).
  const blocks = (node: (typeof nodes)[number]): number => typeof node === "string" ? 1 : "name" in node ? 0
    : node.container === "tabs" ? 1 : node.children.reduce((sum, child) => sum + blocks(child), 0);
  const stacked = nodes.reduce((sum, node) => sum + blocks(node), 0) > 1;
  const body = <Region nodes={nodes} label={t("panel.title")} describe={tabItem} exposed={exposed && !panelCollapsed}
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
      return <InspectorLeaf key={contentKey} visible={visible} drilledIn={drilledIn}
        list={exposed => <SectionPages tabLabel={item.label}>{renderList(item.id, exposed)}</SectionPages>} detail={drilledIn && detail ? renderDetail(item, detail, closeDetail) : null} />;
    }} />;
  return <aside id="conversation-right-panel" ref={root} class={`details${panelCollapsed ? " details-collapsed" : ""}`} aria-label={t("panel.title")} data-panel-root="" aria-busy={opening || undefined} data-phone-panel={phone || undefined} data-panel-rail={panelCollapsed ? "" : undefined}>
    {panelCollapsed && <PanelTabs label={t("panel.title")} items={tabs} selected={selected} rail onSelect={select} />}
    <HeadingLevel.Provider value={2}><div class="inspector-region" data-stock={stock || undefined} data-stack={stacked || undefined} hidden={panelCollapsed}>{body}</div></HeadingLevel.Provider>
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

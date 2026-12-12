import { type ComponentChildren, type RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ReadonlySignal } from "@preact/signals-core";
import type { Translate } from "../../../ui-core/src/i18n";
import type { RightPanelDetail, RightPanelTab } from "../../../ui-core/src/model";
import { Button } from "../system/components/Button";
import { Icon } from "../system/components/Icon";
import { PanelTabs, type PanelTabItem } from "../system/components/PanelTabs";
import { PanelPage } from "../system/components/PanelTabs/PanelPage";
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
  onSelect, onCloseDetail, onToggle, renderList, renderDetail, compose }: {
  root: RefObject<HTMLElement>; t: Translate; tabs: readonly PanelTabItem[]; selected: RightPanelTab;
  tab: ReadonlySignal<RightPanelTab>; detailInput: ReadonlySignal<RightPanelDetail | undefined>;
  panelCollapsed: boolean; phone?: boolean; onSheetActiveLabel?: (label: string | undefined) => void;
  onSelect: (tab: RightPanelTab) => void; onCloseDetail: () => void; onToggle: () => void;
  compose?: (tabs: ComponentChildren, leaf: (id: string, visible: boolean) => ComponentChildren) => ComponentChildren;
  renderList: (id: string, visible: boolean) => ComponentChildren;
  renderDetail: (tab: PanelTabItem, detail: RightPanelDetail, close: () => void) => ComponentChildren;
}) {
  const detail = detailInput.value;
  // The Thread-keyed host retains a tab after its first visit; hiding content is not unmounting it.
  const [openedTabs, setOpenedTabs] = useState<ReadonlySet<RightPanelTab>>(() => new Set());
  useLayoutEffect(() => {
    if (!panelCollapsed) setOpenedTabs(prior => prior.has(selected) ? prior : new Set([...prior, selected]));
  }, [panelCollapsed, selected]);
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
  const defaultTabs = <>
    <PanelTabs label={t("panel.title")} items={tabs} selected={selected} rail={panelCollapsed} placement={phone ? "sheet" : "dock"} onSheetActiveLabel={onSheetActiveLabel} onSelect={select} />
    <div class="panel-pages">
      {tabs.map(tab => {
        const { active, drilledIn, hidden } = panelPage(tab.id, selected, detail, panelCollapsed);
        const mounted = (active && !panelCollapsed) || openedTabs.has(tab.id as RightPanelTab);
        return <PanelPage key={tab.id} id={tab.id} hidden={hidden}>
          <div class="panel-list-frame" hidden={drilledIn}>{mounted ? renderList(tab.id, !hidden && !drilledIn) : null}</div>
          {drilledIn && detail ? renderDetail(tab, detail, closeDetail) : null}
        </PanelPage>;
      })}
    </div>
  </>;
  const leaf = (id: string, visible: boolean) => {
    const item = tabs.find(item => item.id === id);
    return visible && detail && selected === id && item ? renderDetail(item, detail, closeDetail) : renderList(id, visible);
  };
  return <aside id="conversation-right-panel" ref={root} class={`details${panelCollapsed ? " details-collapsed" : ""}`} aria-label={t("panel.title")} data-panel-root="" data-phone-panel={phone || undefined} data-panel-rail={panelCollapsed ? "" : undefined}>
    {compose && !panelCollapsed ? compose(defaultTabs, leaf) : defaultTabs}
    {!phone ? <ShellFooter side="right"><ShellToggle panel expanded={!panelCollapsed} label={t(panelCollapsed ? "panel.expand" : "panel.collapse")} onClick={onToggle} /></ShellFooter> : null}
  </aside>;
}

import { type CountFact } from "../StableValue";
import { cappedBadgeCount, fullCount } from "../StableValue/spelling";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, type IconRole } from "../Icon";
import { Tooltip } from "../Tooltip";

export interface PanelTabItem {
  readonly id: string;
  readonly label: string;
  readonly heading?: string;
  readonly icon?: IconRole;
  readonly count?: CountFact;
}

export function PanelTabs(props: {
  readonly label: string;
  readonly items: readonly PanelTabItem[];
  readonly selected: string;
  readonly rail?: boolean;
  readonly placement?: "dock" | "sheet";
  readonly onSheetActiveLabel?: (label: string | undefined) => void;
  readonly onSelect: (id: string) => void;
}) {

  const [railFocus, setRailFocus] = useState<string>();
  const availableWidth = useRef<HTMLDivElement>(null);
  const fullRow = useRef<HTMLDivElement>(null);
  const activeRow = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<"all" | "active" | "icons">("all");
  useLayoutEffect(() => {
    const widthSource = availableWidth.current;
    const full = fullRow.current;
    const active = activeRow.current;
    if (props.rail || !widthSource || !full || !active) return;
    const fit = () => {
      const width = widthSource.getBoundingClientRect().width;
      setMode(full.getBoundingClientRect().width <= width ? "all" : active.getBoundingClientRect().width <= width ? "active" : "icons");
    };
    fit();
    const observer = new ResizeObserver(fit);
    for (const element of [widthSource, full, active]) observer.observe(element);
    return () => observer.disconnect();
  }, [props.rail]);
  const active = props.items.find(item => item.id === props.selected);
  const textRequired = props.items.some(item => !item.icon);
  const labels = textRequired ? "all" : mode;
  const activeLabel = labels === "icons" ? active?.heading ?? active?.label : undefined;
  useLayoutEffect(() => { props.onSheetActiveLabel?.(activeLabel); }, [props.onSheetActiveLabel, activeLabel]);
  const parts = (item: PanelTabItem) => {
    const icon = item.icon ? <Icon role={item.icon} size="small" /> : null;
    const label = <span class="panel-tab-label" data-icon-label={props.rail ? undefined : ""}>{item.label}</span>;
    const full = fullCount(item.count);
    if (props.rail) return <>{icon}{label}{full ? <span class="panel-tab-count">{full}</span> : null}</>;
    const count = cappedBadgeCount(item.count);
    const badge = (overlay = false) => count && <span class={`panel-tab-count${overlay ? " panel-tab-overlay" : ""}`} data-single={count.length === 1}>{count}</span>;
    return <><span class="panel-tab-icon">{icon}{badge(true)}</span>{label}<span class="panel-tab-count-slot">{badge()}</span></>;
  };
  const measureItems = () => props.items.map(item => <span key={item.id} class="panel-tab" data-selected={props.selected === item.id}>{parts(item)}</span>);
  return <div class="panel-tabs-control" data-tab-placement={props.placement ?? "dock"}>
    {!props.rail ? <div ref={availableWidth} class="panel-tabs-measure" aria-hidden="true">
      <div ref={fullRow} class="panel-tabs-row">{measureItems()}</div>
      <div ref={activeRow} class="panel-tabs-row" data-labels="active">{measureItems()}</div>
    </div> : null}
    {!props.rail && props.placement !== "sheet" && activeLabel ? <div class="panel-tabs-heading">{props.label} · {activeLabel}</div> : null}
    <div class={`panel-tabs${props.rail ? " panel-tabs-rail" : " panel-tabs-row"}`} data-labels={props.rail ? undefined : labels} data-text-required={textRequired || undefined} role="tablist" aria-label={props.label} aria-orientation={props.rail ? "vertical" : "horizontal"} onKeyDown={event => {
    const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]")];
    const index = tabs.indexOf(event.target as HTMLButtonElement);
    if (index < 0 || tabs.length === 0) return;
    const next = event.key === (props.rail ? "ArrowDown" : "ArrowRight") ? (index + 1) % tabs.length
      : event.key === (props.rail ? "ArrowUp" : "ArrowLeft") ? (index + tabs.length - 1) % tabs.length
      : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
    if (next >= 0) { event.preventDefault(); tabs[next]?.focus(); if (!props.rail) props.onSelect(props.items[next]!.id); }
  }}>
    {props.items.map(item => {
      const full = fullCount(item.count);
      const tab = <button type="button" class="panel-tab" role="tab" aria-selected={props.selected === item.id} aria-controls={`panel-page-${item.id}`} id={`panel-tab-${item.id}`} aria-label={full ? `${item.heading ?? item.label} ${full}` : item.heading ?? item.label} data-panel-tab={item.id} aria-describedby={props.rail ? `panel-tip-${item.id}` : undefined} onFocus={() => { if (props.rail) setRailFocus(item.id); }} tabIndex={(props.rail ? railFocus ?? props.selected : props.selected) === item.id ? 0 : -1} key={item.id} onClick={() => props.onSelect(item.id)}>
      {parts(item)}
      {props.rail && <span id={`panel-tip-${item.id}`} class="panel-tab-tip" role="tooltip">{item.heading ?? item.label}</span>}
    </button>;
      return !props.rail && item.heading ? <Tooltip key={item.id} label={item.heading}>{tab}</Tooltip> : tab;
    })}
    </div>
  </div>;
}

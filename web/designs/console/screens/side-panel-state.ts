import type { RightPanelTab } from "../../../ui-core/src/model";

type Detail = { id: string; kind: string; activityRowOnPhone?: boolean };
export type PanelFocusTarget = { tab: RightPanelTab; rowId?: string };
export type SidePanelIntent = { type: "select"; tab: RightPanelTab } | { type: "back" };

export function transitionSidePanel(intent: SidePanelIntent, tab: RightPanelTab, detail: Detail | undefined, phone: boolean) {
  if (intent.type === "select") return { kind: "select", tab: intent.tab } as const;
  const rowId = phone && detail?.activityRowOnPhone ? detail.id : undefined;
  return { kind: "close", focus: { tab, rowId } satisfies PanelFocusTarget } as const;
}

export function canRestorePanelFocus(target: PanelFocusTarget, tab: RightPanelTab, detail: Detail | undefined, collapsed: boolean) {
  return target.tab === tab && !detail && !collapsed;
}

export function panelPage(tab: string, selected: RightPanelTab, detail: Detail | undefined, collapsed: boolean) {
  const active = tab === selected;
  const drilledIn = active && !collapsed && !!detail && (selected === "possessions") === (detail.kind === "attachment" || detail.kind === "artifact");
  return { active, drilledIn, hidden: !active || collapsed };
}

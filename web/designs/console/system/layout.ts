import {
  readRightPanelWidth, readSidebarWidth, RIGHT_PANEL_WIDTH_DEFAULT, RIGHT_PANEL_WIDTH_MIN, SIDEBAR_WIDTH_DEFAULT, SIDEBAR_WIDTH_MIN, type Prefs,
} from "../../../ui-core/src/prefs";

/** The app width from which layout.css docks the right panel (`@container app (width < 1180px)` switches to compact). */
export const DOCK_MIN_APP_WIDTH = 1180;
/** Width of a collapsed pane's rail (`--size-shell-rail`, tokens/*.css). */
export const SHELL_RAIL_WIDTH = 51;
/**
 * The narrowest conversation column the layout already guarantees: at the docking width the app is
 * DOCK_MIN_APP_WIDTH wide with the default sidebar and default right panel beside the column.
 */
export const CONVERSATION_MIN_WIDTH = DOCK_MIN_APP_WIDTH - SIDEBAR_WIDTH_DEFAULT - RIGHT_PANEL_WIDTH_DEFAULT;

export interface WidthBounds { width: number; min: number; max: number }
export interface ShellWidths { sidebar: WidthBounds; right: WidthBounds }
export interface ShellFacts {
  /** Measured app width; 0 until measured, which leaves the maximum open. */
  appWidth: number;
  sidebarCollapsed: boolean;
  /** Whether the conversation view docks the right panel at all, and whether it is collapsed to its rail. */
  rightPanel: "absent" | "expanded" | "collapsed";
}

/**
 * The one owner of both panels' bounds: each maximum is the app width minus the other pane minus
 * CONVERSATION_MIN_WIDTH. Saved widths are only displayed clamped; callers never write the result back.
 */
export function shellWidths(prefs: Pick<Prefs, "sidebarWidth" | "rightPanelWidth">, { appWidth, sidebarCollapsed, rightPanel }: ShellFacts): ShellWidths {
  const room = appWidth > 0 ? appWidth - CONVERSATION_MIN_WIDTH : Infinity;
  const docked = rightPanel !== "absent" && (appWidth === 0 || appWidth >= DOCK_MIN_APP_WIDTH);
  const space = (shown: number, collapsed: boolean, present: boolean) => collapsed ? SHELL_RAIL_WIDTH : present ? shown : 0;
  // The sidebar is fitted first against the narrowest right panel, then the right panel against the shown sidebar.
  const sidebarWidth = Math.min(Math.max(SIDEBAR_WIDTH_MIN, room - space(RIGHT_PANEL_WIDTH_MIN, rightPanel === "collapsed", docked)), readSidebarWidth(prefs.sidebarWidth));
  const rightMax = Math.max(RIGHT_PANEL_WIDTH_MIN, room - space(sidebarWidth, sidebarCollapsed, true));
  const rightWidth = Math.min(rightMax, readRightPanelWidth(prefs.rightPanelWidth));
  const sidebarMax = Math.max(SIDEBAR_WIDTH_MIN, room - space(rightWidth, rightPanel === "collapsed", docked));
  return {
    sidebar: { width: sidebarWidth, min: SIDEBAR_WIDTH_MIN, max: sidebarMax },
    right: { width: rightWidth, min: RIGHT_PANEL_WIDTH_MIN, max: rightMax },
  };
}

/**
 * What the docked right panel takes beside the conversation as rendered: the width being dragged, else the saved one, or
 * the rail when collapsed; none where the panel does not dock. The conversation's panes are fitted to what is left whether
 * or not the panel shows a Thread, so showing or hiding it never moves them.
 */
export function rightPanelReservation(prefs: Pick<Prefs, "sidebarWidth" | "rightPanelWidth" | "panelCollapsed">, facts: Omit<ShellFacts, "rightPanel">, docks: boolean): number {
  if (!docks) return 0;
  return prefs.panelCollapsed ? SHELL_RAIL_WIDTH : shellWidths(prefs, { ...facts, rightPanel: "expanded" }).right.width;
}

export function layoutWidthStyle(prefs: Pick<Prefs, "sidebarWidth" | "rightPanelWidth">, facts: ShellFacts) {
  const { sidebar, right } = shellWidths(prefs, facts);
  return {
    ...(Number.isFinite(prefs.sidebarWidth) && { "--size-sidebar": `${sidebar.width}px` }),
    ...((Number.isFinite(prefs.rightPanelWidth) || facts.rightPanel === "expanded") && { "--size-right-panel": `${right.width}px` }),
  };
}

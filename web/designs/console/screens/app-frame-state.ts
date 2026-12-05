import type { ListFilter } from "../../../data/src/store";

export type PanelPlacement = "header" | "footer" | "dock";

export type FrameState = { mode?: "drawer" | "dock"; compactPanel?: boolean; drawer: boolean; settings: boolean; query: string; filters: ListFilter };
export const initialFrame: FrameState = { drawer: false, settings: false, query: "", filters: {} };
export type FrameIntent = { type: "measure"; narrow: boolean; compactPanel?: boolean } | { type: "drawer"; open: boolean }
  | { type: "settings"; action: "toggle" | "close" } | { type: "query"; value: string }
  | { type: "filter"; change: ListFilter } | { type: "clear" };
export function transitionFrame(state: FrameState, intent: FrameIntent): FrameState {
  switch (intent.type) {
    case "measure": {
      const mode = intent.narrow ? "drawer" : "dock";
      const drawer = intent.narrow && state.drawer;
      return mode === state.mode && drawer === state.drawer && intent.compactPanel === state.compactPanel ? state
        : { ...state, mode, drawer, ...(intent.compactPanel !== undefined ? { compactPanel: intent.compactPanel } : {}) };
    }
    case "drawer": return state.drawer === intent.open ? state : { ...state, drawer: intent.open };
    case "settings": return { ...state, settings: intent.action === "toggle" && !state.settings };
    case "query": return { ...state, query: intent.value };
    case "filter": return { ...state, filters: { ...state.filters, ...intent.change } };
    case "clear": return { ...state, query: "", filters: {} };
  }
}
export function projectFrame(state: FrameState, collapsed: boolean, selecting: boolean) {
  const narrow = state.mode === "drawer";
  const panelPlacement: PanelPlacement = narrow ? "header" : state.compactPanel ? "footer" : "dock";
  return { narrow, panelPlacement, drawerOpen: narrow && state.drawer, sidebarVisible: state.mode !== undefined && (narrow ? state.drawer : !collapsed), showDestinations: !(narrow && selecting) };
}

export type SidebarPosition = { id: string; index: number; next?: string; previous?: string };
export function rememberSidebarLink(position: SidebarPosition | undefined, id: string, ids: readonly string[]): SidebarPosition | undefined {
  const index = ids.indexOf(id);
  return index < 0 ? position : { id, index, next: ids[index + 1], previous: ids[index - 1] };
}
export function sidebarFocusLink(links: readonly { id: string; href: string | null }[], linkId: string, href: string | undefined, position?: SidebarPosition) {
  const direct = links.find(link => link.id === linkId) ?? (href ? links.find(link => link.href === href) : undefined);
  if (direct) return { id: direct.id, direct: true };
  if (position?.id !== linkId) return;
  const neighbor = links.find(link => link.id === position.next) ?? links.find(link => link.id === position.previous)
    ?? links[Math.min(position.index, links.length - 1)];
  return neighbor && { id: neighbor.id, direct: false };
}

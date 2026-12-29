import { batch, computed, signal } from "@preact/signals-core";
import type { ConversationBinding } from "./conversation-binding";
import type { PendingItem } from "./pending";
import type { ReplySide } from "../../data/src";

export type RightPanelTab = "work" | "decisions" | "outputs" | "thread";
export type RightPanelTarget = Readonly<{ kind: "step" | "message" | "reply" | "attachment" | "artifact" | "schedule" | "service" | "context-command"; id: string; replySide?: ReplySide }> | Readonly<{ kind: "human-question"; id: string; question: PendingItem; binding: ConversationBinding }>;
export type RightPanelDetail = RightPanelTarget & Readonly<{ opener?: () => boolean; activityRowOnPhone?: boolean }>;
export type PanelPreference = Readonly<{ visible: () => boolean; collapsed: () => boolean; write: (collapsed: boolean) => void }>;

export type PanelState = { tab: RightPanelTab; openers: Partial<Record<RightPanelTab, RightPanelTarget>>; detail?: RightPanelTarget | undefined; phone?: boolean; layoutTab?: string };
type Event = { type: "close" } | { type: "reset"; keepTab: boolean } | { type: "tab"; tab: RightPanelTab }
  | { type: "layout-tab"; id: string }
  | { type: "open"; target: RightPanelTarget; allowed: boolean; phone: boolean };
export function transitionPanel(state: PanelState, event: Event): PanelState {
  if (event.type === "reset") return { tab: event.keepTab ? state.tab : "work", openers: {}, ...(event.keepTab && state.layoutTab ? { layoutTab: state.layoutTab } : {}) };
  if (event.type === "tab") return { tab: event.tab, openers: state.openers };
  if (event.type === "layout-tab") return { tab: state.tab, openers: state.openers, layoutTab: event.id };
  if (event.type !== "open") return { tab: state.tab, openers: state.openers, ...(state.layoutTab ? { layoutTab: state.layoutTab } : {}) };
  if (!event.allowed) return state;
  const { target } = event;
  const tab = target.kind === "reply" || target.kind === "human-question" ? "decisions" : target.kind === "step" || target.kind === "message" ? "work" : target.kind === "artifact" || target.kind === "attachment" ? "outputs" : "thread";
  return { tab, openers: { ...state.openers, [tab]: target }, detail: target, phone: event.phone };
}

export class RightPanel {
  private readonly state = signal<PanelState>({ tab: "work", openers: {} });
  private focus: (() => boolean) | undefined;
  private preference?: PanelPreference;
  readonly tab = computed(() => this.state.value.tab);
  readonly layoutTab = computed(() => this.state.value.layoutTab);
  readonly opener = computed(() => this.state.value.openers);
  readonly detail = computed<RightPanelDetail | undefined>(() => {
    const { detail, phone } = this.state.value;
    return detail ? { ...detail, opener: this.focus, ...(phone ? { activityRowOnPhone: true } : {}) } : undefined;
  });
  bind(preference: PanelPreference) {
    this.preference = preference;
    return () => { if (this.preference === preference) this.preference = undefined; };
  }
  toggle() { const p = this.preference; if (p?.visible()) p.write(!p.collapsed()); }
  private expand() { const p = this.preference; if (p?.visible() && p.collapsed()) p.write(false); }
  private advance(event: Event, focus?: () => boolean) {
    const previous = this.state.peek();
    const next = transitionPanel(previous, event);
    if (next === previous) return;
    batch(() => {
      this.focus = focus;
      this.state.value = next;
      if (event.type === "open" || event.type === "tab") this.expand();
    });
  }
  select(tab: RightPanelTab) { this.advance({ type: "tab", tab }); }
  selectLayoutTab(id: string) { this.advance({ type: "layout-tab", id }); }
  open(target: RightPanelTarget, opener: (() => boolean) | undefined, fromPanel: boolean, phone: boolean) {
    this.advance({ type: "open", target, allowed: fromPanel || !this.preference || this.preference.visible(), phone }, opener);
  }
  close() { this.advance({ type: "close" }); }
  reset(keepTab = false) { this.advance({ type: "reset", keepTab }); }
}

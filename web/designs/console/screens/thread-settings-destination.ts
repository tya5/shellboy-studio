import { createContext, h, type ComponentChildren } from "preact";
import { useContext, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Translate } from "../../../ui-core/src/i18n";
import type { RightPanelTab } from "../../../ui-core/src/model";
import type { MenuEntry } from "../system/components/Menu";
import type { ConversationPanel } from "./ConversationSurfaceView";
import { qualifiedSettingsDestination, type ConversationSurfaceIntent } from "./conversation-surface-state";
import type { SettingsDestination } from "./ThreadSettingsPanel";

export type InstructionsRequest = { instance: string; thread: string; field: "instructions" };

type Scope = { thread?: string; instance?: string | null };
const InstructionsBinding = createContext<{
  scope: Scope; select(scope: Scope): void; request?: InstructionsRequest; consume(): void;
} | undefined>(undefined);

export function ThreadInstructionsBinding({ scope, children }: { scope: Scope; children: ComponentChildren }) {
  const current = useRef(scope);
  current.current = scope;
  const [request, setRequest] = useState<InstructionsRequest>();
  return h(InstructionsBinding.Provider, { value: { scope, request,
    select: ({ thread, instance }) => {
      if (thread && instance && thread === current.current.thread && instance === current.current.instance) {
        setRequest({ instance, thread, field: "instructions" });
      }
    },
    consume: () => setRequest(value => value === request ? undefined : value),
  } }, children);
}

export function useThreadSettingsEntry(t: Translate, displayedThread?: string): MenuEntry | undefined {
  const binding = useContext(InstructionsBinding);
  const scope = binding?.scope;
  if (!binding || !scope?.instance || !scope.thread || scope.thread !== displayedThread) return;
  return { key: "thread-settings", icon: "settings.applicationPanel", label: t("instructions.threadSettings"), onSelect: () => binding.select(scope) };
}

export function useThreadSettingsDestination({ instance, thread, tab, requestedDestination, dispatch,
  panel, panelCollapsed, setTab, onExpandDockedPanel }: {
  instance?: string; thread?: string; tab: RightPanelTab;
  requestedDestination?: SettingsDestination; dispatch(event: ConversationSurfaceIntent): void;
  panel: ConversationPanel; panelCollapsed: boolean; setTab(tab: RightPanelTab): void; onExpandDockedPanel?: () => void;
}) {
  const binding = useContext(InstructionsBinding);
  const request = binding?.request;
  const destination = qualifiedSettingsDestination(requestedDestination, { instance, thread, tab });
  useLayoutEffect(() => {
    if (destination !== requestedDestination) dispatch({ type: "scope", instance, thread, tab });
  }, [destination, requestedDestination, instance, thread, tab]);
  const clearDestination = () => dispatch({ type: "destination", destination: undefined });
  const openPhonePanelIfHidden = () => { if (panel.kind === "sheet-closed") panel.open(); };
  const revealPanel = () => {
    openPhonePanelIfHidden();
    if (panel.kind === "docked" && panelCollapsed) onExpandDockedPanel?.();
  };
  const [disclosure, setDisclosure] = useState<{ kind: "info" | "settings"; key: number }>();
  /** `target` is the Thread the action came from when it is not yet the shown one (a pane made current by it). */
  const openThreadPanel = (tab: "info" | "settings", field: SettingsDestination["field"] = "connection", target = thread) => {
    setDisclosure(prev => ({ kind: tab, key: (prev?.key ?? 0) + 1 }));
    if (tab === "settings" && target) {
      const next: SettingsDestination = { instance, thread: target, field, consume: () => dispatch({ type: "consume", destination: next }) };
      dispatch({ type: "destination", destination: next });
    } else clearDestination();
    setTab("thread");
    revealPanel();
  };
  /** The Conversation footer rows open the Work tab: held messages and the full recovery content. */
  const openWorkPanel = () => {
    clearDestination();
    setTab("work");
    revealPanel();
  };
  useLayoutEffect(() => {
    if (!request) return;
    if (request.thread === thread && request.instance === instance) openThreadPanel("settings", request.field);
    binding?.consume();
  }, [request, thread, instance]);
  return { destination, clearDestination, disclosure, openThreadPanel, openWorkPanel, openPhonePanelIfHidden };
}

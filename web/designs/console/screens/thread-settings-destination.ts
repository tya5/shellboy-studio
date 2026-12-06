import { useLayoutEffect, useState } from "preact/hooks";
import type { Translate } from "../../../ui-core/src/i18n";
import type { RightPanelTab } from "../../../ui-core/src/model";
import type { MenuEntry } from "../system/components/Menu";
import type { ConversationPanel } from "./ConversationSurfaceView";
import { qualifiedSettingsDestination, type ConversationSurfaceIntent } from "./conversation-surface-state";
import type { SettingsDestination } from "./ThreadSettingsPanel";

export type InstructionsRequest = { instance: string; thread: string; field: "instructions" };

export function useInstructionsBinding(readScope: () => { thread?: string; instance?: string | null }) {
  const [instructionRequest, setRequest] = useState<InstructionsRequest>();
  return {
    onThreadSettings: () => {
      const { thread, instance } = readScope();
      if (thread && instance) setRequest({ thread, instance, field: "instructions" });
    },
    instructionRequest,
    consumeInstructions: () => setRequest(undefined),
  };
}

export function threadSettingsEntry(t: Translate, onSelect: () => void): MenuEntry {
  return { key: "thread-settings", icon: "settings.applicationPanel", label: t("instructions.threadSettings"), onSelect };
}

export function useThreadSettingsDestination({ request, consumeRequest, instance, thread, tab, requestedDestination, dispatch,
  panel, panelCollapsed, setTab, onExpandDockedPanel }: {
  request?: InstructionsRequest; consumeRequest?: () => void; instance?: string; thread?: string; tab: RightPanelTab;
  requestedDestination?: SettingsDestination; dispatch(event: ConversationSurfaceIntent): void;
  panel: ConversationPanel; panelCollapsed: boolean; setTab(tab: RightPanelTab): void; onExpandDockedPanel?: () => void;
}) {
  const destination = qualifiedSettingsDestination(requestedDestination, { thread, tab });
  useLayoutEffect(() => {
    if (destination !== requestedDestination) dispatch({ type: "scope", thread, tab });
  }, [destination, requestedDestination, thread, tab]);
  const clearDestination = () => dispatch({ type: "destination", destination: undefined });
  const openPhonePanelIfHidden = () => { if (panel.kind === "sheet-closed") panel.open(); };
  const openThreadPanel = (tab: "info" | "settings", field: SettingsDestination["field"] = "connection") => {
    if (tab === "settings" && thread) {
      const next: SettingsDestination = { thread, field, consume: () => dispatch({ type: "consume", destination: next }) };
      dispatch({ type: "destination", destination: next });
    } else clearDestination();
    setTab(tab);
    openPhonePanelIfHidden();
    if (panel.kind === "docked" && panelCollapsed) onExpandDockedPanel?.();
  };
  useLayoutEffect(() => {
    if (!request) return;
    if (request.thread === thread && request.instance === instance) openThreadPanel("settings", request.field);
    consumeRequest?.();
  }, [request, thread, instance]);
  return { destination, clearDestination, openThreadPanel, openPhonePanelIfHidden };
}

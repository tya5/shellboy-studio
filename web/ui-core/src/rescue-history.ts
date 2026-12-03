import { computed } from "@preact/signals-core";
import { materializeHistoryPresentation } from "./conversation";
import { defaultBridgeUrl, ShellboyData, WebSocketTransport } from "../../data/src";
import { AppModel } from "./model";

/** Same retained History reader as Conversation, on the separate rescue bridge. */
export function openRescueHistory(main: AppModel, thread: string) {
  const data = new ShellboyData({
    retainedBudget: main.data.retainedBudget,
    transport: new WebSocketTransport({ url: () => defaultBridgeUrl().replace(/\/ws$/, "/rescue-history") }),
    schedule: callback => void requestAnimationFrame(callback),
  });
  const model = new AppModel({ data });
  model.applyRoute({ view: "conversation", threadId: thread });
  model.startConversationReader();
  const rows = computed(() => {
    const reader = model.longReader.value;
    const snapshot = reader?.acceptedView.current;
    return snapshot ? materializeHistoryPresentation(snapshot.rows, undefined, snapshot.revision ?? 0).rows : [];
  });
  return { rows, start: () => data.start(), close: () => { model.dispose(); data.stop(); } };
}

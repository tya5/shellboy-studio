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
  return { rows: model.conversation, start: () => data.start(), close: () => { model.dispose(); data.stop(); } };
}

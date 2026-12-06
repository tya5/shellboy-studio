import { useEffect, useRef } from "preact/hooks";
import { appTabKey } from "../../../ui-core/src/apps";
import { readAppMessage, type AppModel } from "../../../ui-core/src";

export function useAppFrameRelay(model: AppModel, theme: string) {
  const apps = model.apps;
  const frames = useRef(new Map<string, HTMLIFrameElement>());
  useEffect(() => {
    // An opaque origin has no name to target, so "*": it goes to this frame's window and nowhere else.
    const send = (frame: HTMLIFrameElement, message: Record<string, unknown>) => frame.contentWindow?.postMessage({ shellboy: true, ...message }, "*");
    for (const tab of apps.tabs.peek().filter(tab => tab.owner === model.data.owner.peek())) {
      const frame = frames.current.get(appTabKey(tab.name, tab.query));
      if (frame) send(frame, { type: "theme", theme });
    }
    const onMessage = (e: MessageEvent) => {
      // The frame identifies the app, never anything the page says.
      const tab = apps.tabs.peek().find((x) => x.owner === model.data.owner.peek() && frames.current.get(appTabKey(x.name, x.query))?.contentWindow === e.source);
      if (!tab || e.origin !== "null") return;
      const frame = frames.current.get(appTabKey(tab.name, tab.query));
      const message = readAppMessage(e.data);
      if (!frame || !message) return;
      if (message.type === "error") apps.report(tab.name, message, tab.query);
      else if (message.type === "ready") { send(frame, { type: "theme", theme }); }
      else void apps.call(tab.name, message.op, message.args, tab.query).then((reply) => {
        if (tab.owner !== model.data.owner.peek()) return;
        if (message.op === "app.info" && reply.ok && typeof reply.result === "object" && reply.result !== null) {
          reply = { ...reply, result: { ...reply.result, params: tab.params } };
        }
        send(frame, { type: "reply", id: message.id, ...reply });
      });
    };
    addEventListener("message", onMessage);
    return () => removeEventListener("message", onMessage);
  }, [apps, theme]);
  return frames;
}

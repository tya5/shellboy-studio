import { useLayoutEffect, useRef, type Inputs } from "preact/hooks";
import { appTabKey } from "../../../ui-core/src/apps";
import { readAppMessage, type AppModel } from "../../../ui-core/src";
import { peekOwnerScope } from "../../../ui-core/src/owner-connection";

type Theme = {theme: string; tokens?: Readonly<Record<string, string>>};
type Reply = {ok: unknown; result?: unknown; error?: unknown};
type FrameError = Extract<ReturnType<typeof readAppMessage>, {type: "error"}>;
type Frame = {
  frame: HTMLIFrameElement;
  params: object;
  current(): boolean;
  call(op: string, args: unknown): Promise<Reply>;
  report(error: FrameError): void;
};

function send(frame: HTMLIFrameElement, message: Record<string, unknown>) {
  // The opaque origin has no name to target. Send only to this frame's window.
  frame.contentWindow?.postMessage({shellboy: true, ...message}, "*");
}

export function useFrameMessages(theme: Theme, targets: () => Iterable<Frame>, lifetime: Inputs) {
  const latest = useRef({theme, targets});
  latest.current = {theme, targets};
  useLayoutEffect(() => {
    let live = true;
    const handle = (event: MessageEvent) => {
      if (event.origin !== "null") return;
      const target = [...latest.current.targets()].find(target => target.frame.contentWindow === event.source && target.current());
      if (!target) return;
      const message = readAppMessage(event.data);
      if (!message) return;
      if (message.type === "ready") send(target.frame, {type: "theme", ...latest.current.theme});
      else if (message.type === "error") target.report(message);
      else void target.call(message.op, message.args).then(reply => {
        if (!live || !target.current()) return;
        if (message.op === "app.info" && reply.ok && typeof reply.result === "object" && reply.result !== null) {
          reply = {...reply, result: {...reply.result, params: target.params}};
        }
        send(target.frame, {type: "reply", id: message.id, ...reply});
      });
    };
    addEventListener("message", handle);
    return () => { live = false; removeEventListener("message", handle); };
  }, lifetime);
  useLayoutEffect(() => {
    for (const target of latest.current.targets()) if (target.current()) send(target.frame, {type: "theme", ...theme});
  }, [theme, ...lifetime]);
}

export function useAppFrameRelay(model: AppModel, theme: Theme) {
  const apps = model.apps;
  const frames = useRef(new Map<string, HTMLIFrameElement>());
  useFrameMessages(theme, function* () {
    for (const tab of apps.tabs.peek()) {
      const key = appTabKey(tab.name, tab.query);
      const frame = frames.current.get(key);
      if (!frame || tab.owner !== peekOwnerScope(model.data)) continue;
      yield {
        frame, params: tab.params,
        current: () => tab.owner === peekOwnerScope(model.data) && frames.current.get(key) === frame,
        call: (op, args) => apps.call(tab.name, op, args, tab.query),
        report: error => apps.report(tab.name, error, tab.query),
      };
    }
  }, [apps]);
  return frames;
}

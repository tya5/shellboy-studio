import { useLayoutEffect, useMemo, useRef, type Inputs } from "preact/hooks";
import { effect, signal } from "@preact/signals-core";
import { appTabKey, type AppScreen, type OpenApp } from "../../../ui-core/src/apps";
import { readAppMessage, type AppModel } from "../../../ui-core/src";

type Theme = {theme: string; tokens?: Readonly<Record<string, string>>};
type Reply = {ok: unknown; result?: unknown; error?: unknown};
type FrameError = Extract<ReturnType<typeof readAppMessage>, {type: "error"}>;
type Frame = {
  frame: HTMLIFrameElement;
  params: object;
  screen?(): AppScreen;
  current(): boolean;
  call(op: string, args: unknown): Promise<Reply>;
  report(error: FrameError): void;
  /** Shows the Inbox on one question; absent while this App is not on screen in Studio. */
  openQuestion?: ((messageId: string) => void) | undefined;
};

function send(frame: HTMLIFrameElement, message: Record<string, unknown>) {
  // The opaque origin has no name to target. Send only to this frame's window.
  frame.contentWindow?.postMessage({shellboy: true, ...message}, "*");
}

/**
 * An App's `inbox.open`, answered by the page itself. Only the shown App that holds the focus may take the person to
 * their Inbox: that is the App in use, though not proof of a press.
 */
function openQuestion(target: Frame, args: unknown): Reply {
  const message = (args as { message?: unknown } | null)?.message;
  if (typeof message !== "string" || !message) return {ok: false, error: {code: "invalid_args", message: "messageId is required"}};
  if (!target.openQuestion || document.activeElement !== target.frame || !document.hasFocus())
    return {ok: false, error: {code: "not_in_use", message: "Only the App in use in Studio can open a question."}};
  target.openQuestion(message);
  return {ok: true};
}

/** One value can be in flight. An acknowledgement reads the newest projection, not a backlog. */
function followScreen(port: MessagePort, read: () => AppScreen | undefined, ended: () => void) {
  const credit = signal(true);
  let last: string | undefined;
  const dispose = effect(() => {
    if (!credit.value) return;
    const value = read();
    if (!value) return;
    const key = JSON.stringify(value);
    if (key === last) return;
    last = key;
    credit.value = false;
    port.postMessage(value);
  });
  const close = () => { dispose(); port.close(); };
  port.onmessage = event => { if (event.data === "ack") credit.value = true; else if (event.data === "close") ended(); };
  return close;
}

export function useFrameMessages(theme: Theme, targets: () => Iterable<Frame>, lifetime: Inputs) {
  const latest = useRef({theme, targets});
  latest.current = {theme, targets};
  const render = useMemo(() => signal(0), []);
  const screens = useMemo(() => new Map<HTMLIFrameElement, () => void>(), []);
  const closeScreen = (frame: HTMLIFrameElement) => { screens.get(frame)?.(); screens.delete(frame); };
  useLayoutEffect(() => {
    if (screens.size) {
      const current = new Set([...targets()].filter(target => target.current()).map(target => target.frame));
      for (const frame of screens.keys()) if (!current.has(frame)) closeScreen(frame);
    }
    render.value++;
  });
  useLayoutEffect(() => {
    let live = true;
    const handle = (event: MessageEvent) => {
      if (event.origin !== "null") return;
      const target = [...latest.current.targets()].find(target => target.frame.contentWindow === event.source && target.current());
      if (!target) return;
      const message = readAppMessage(event.data);
      if (!message) return;
      if (message.type === "ready") {
        closeScreen(target.frame);
        send(target.frame, {type: "theme", ...latest.current.theme});
      } else if (message.type === "screen") {
        const port = event.ports[0];
        if (!port) return;
        closeScreen(target.frame);
        screens.set(target.frame, followScreen(port, () => {
          render.value;
          const current = [...latest.current.targets()].find(frame => frame.frame === target.frame && frame.current());
          return live && target.current() && current ? current.screen?.() ?? { state: "none" } : undefined;
        }, () => closeScreen(target.frame)));
      }
      else if (message.type === "error") target.report(message);
      else if (message.op === "inbox.open") send(target.frame, {type: "reply", id: message.id, ...openQuestion(target, message.args)});
      else void target.call(message.op, message.args).then(reply => {
        if (!live || !target.current()) return;
        if (message.op === "app.info" && reply.ok && typeof reply.result === "object" && reply.result !== null) {
          reply = {...reply, result: {...reply.result, params: target.params}};
        }
        send(target.frame, {type: "reply", id: message.id, ...reply});
      });
    };
    addEventListener("message", handle);
    return () => {
      live = false;
      for (const frame of screens.keys()) closeScreen(frame);
      removeEventListener("message", handle);
    };
  }, lifetime);
  useLayoutEffect(() => {
    for (const target of latest.current.targets()) if (target.current()) send(target.frame, {type: "theme", ...theme});
  }, [theme, ...lifetime]);
}

export function useAppFrameRelay(model: AppModel, theme: Theme, shown?: (tab: OpenApp) => boolean) {
  const apps = model.apps;
  const frames = useRef(new Map<string, HTMLIFrameElement>());
  useFrameMessages(theme, function* () {
    for (const tab of apps.tabs.peek()) {
      const key = appTabKey(tab.name, tab.query);
      const frame = frames.current.get(key);
      if (!frame) continue;
      yield {
        frame, params: tab.params,
        current: () => frames.current.get(key) === frame,
        call: (op, args) => apps.call(tab.name, op, args, tab.query),
        report: error => apps.report(tab.name, error, tab.query),
        openQuestion: shown?.(tab) ? id => model.openInboxQuestion(id) : undefined,
      };
    }
  }, [apps]);
  return frames;
}

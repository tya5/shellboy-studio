import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Cancel } from "../../../data/src";
import { type DesignContext } from "../../../ui-core/src";
import type { LayoutApp } from "../../../ui-core/src/layout";
import { CompactApp } from "../system/components";
import { AppFrame } from "../system/components/AppFrame";
import { Notice } from "../system/components/Notice";
import { readFrameMessage, sendAppFrame } from "./app-frame-relay";

type Mounted = { owner: object; spec: LayoutApp; title: string; url: string; session: string; params: object };
const MAX_CALLS = 8;

export function LayoutAppHost({ context, spec, hidden }: { context: DesignContext; spec: LayoutApp; hidden?: boolean }) {
  const { model } = context;
  const t = model.t.value;
  const owner = model.data.owner.value;
  const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
  const thread = useMemo(() => model.data.threadContext(spec.threadId), [model, spec.threadId]);
  const [state, setState] = useState<Mounted | { owner: object; spec: LayoutApp; failed: true }>();
  const current = state?.owner === owner && state.spec === spec ? state : undefined;
  const mounted = current && !("failed" in current) ? current : undefined;
  const frame = useRef<HTMLIFrameElement>(null);
  const theme = context.customThemes?.frameTheme?.value ?? { theme: context.prefs.value.theme };
  const themeRef = useRef(theme);
  themeRef.current = theme;
  useEffect(() => {
    if (!instance) return;
    const cancel = new Cancel();
    const failed = () => setState({ owner, spec, failed: true });
    void model.data.operations.openLayoutApp(thread, spec.name, spec.params, { cancel, selectedInstance: instance }).then(out => {
      if (cancel.cancelled || owner !== model.data.owner.peek()) return;
      if (!out.ok) return failed();
      const { name, title, thread: returned, url, params, page } = out.value;
      const match = typeof url === "string" ? /^\/a\/([a-f0-9]{32})\/index\.html$/.exec(url) : null;
      if (!match || typeof url !== "string" || name !== spec.name || returned !== thread.threadId || page !== false || typeof title !== "string" || !params || typeof params !== "object" || Array.isArray(params)) return failed();
      setState({ owner, spec, title, url, session: match[1]!, params });
    });
    return () => cancel.cancel();
  }, [model, thread, instance, owner, spec]);

  useLayoutEffect(() => {
    if (!mounted || !instance) return;
    const cancel = new Cancel();
    let calls = 0;
    const handle = (event: MessageEvent) => {
      const target = frame.current;
      if (!target || owner !== model.data.owner.peek()) return;
      const message = readFrameMessage(target, event);
      if (!message) return;
      if (message.type === "ready") { sendAppFrame(target, { type: "theme", ...themeRef.current }); return; }
      if (message.type === "error") { setState({owner, spec, failed: true}); return; }
      if (calls >= MAX_CALLS) { sendAppFrame(target, {type: "reply", id: message.id, ok: false, error: {code: "busy"}}); return; }
      calls++;
      void model.data.operations.callLayoutApp(thread, spec.name, mounted.session, message.op, message.args, {
        cancel, selectedInstance: instance, waits: message.op === "data.wait" || message.op === "events.wait",
      }).then(out => {
        if (cancel.cancelled || frame.current !== target || owner !== model.data.owner.peek()) return;
        const reply = out.ok ? out.value : {ok: false, error: out.error};
        if (message.op === "app.info" && reply.ok && typeof reply.result === "object" && reply.result !== null) {
          sendAppFrame(target, {type: "reply", id: message.id, ...reply, result: {...reply.result, params: mounted.params}});
        } else sendAppFrame(target, {type: "reply", id: message.id, ...reply});
      }).finally(() => { calls--; });
    };
    addEventListener("message", handle);
    return () => { cancel.cancel(); removeEventListener("message", handle); };
  }, [mounted, instance, model, owner, spec, thread]);
  useEffect(() => { if (frame.current) sendAppFrame(frame.current, {type: "theme", ...theme}); }, [theme]);

  return <CompactApp label={spec.name} height={spec.height} hidden={hidden}>
    {mounted ? <AppFrame title={mounted.title} url={mounted.url} hidden={false} frameRef={frame} />
      : <Notice tone={!instance || current ? "wait" : undefined}>{t(!instance || current ? "layout.appUnavailable" : "common.loading")}</Notice>}
  </CompactApp>;
}

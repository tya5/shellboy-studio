import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Cancel } from "../../../data/src";
import { type DesignContext } from "../../../ui-core/src";
import type { LayoutApp } from "../../../ui-core/src/layout";
import { CompactApp } from "../system/components";
import { AppFrame } from "../system/components/AppFrame";
import { SectionLayoutContext } from "../system/components/SectionNav";
import { Notice } from "../system/components/Notice";
import { useFrameMessages } from "./app-frame-relay";
import { ownerScope, peekOwnerScope, scopeInfo } from "../../../ui-core/src/owner-connection";

type Mounted = { owner: object; spec: LayoutApp; title: string; url: string; session: string; params: object };

export function LayoutAppHost({ context, spec }: { context: DesignContext; spec: LayoutApp }) {
  const { model } = context;
  const narrow = !!useContext(SectionLayoutContext)?.narrow;
  const t = model.t.value;
  const owner = ownerScope(model.data);
  const instance = scopeInfo(owner)?.instance_id;
  const thread = useMemo(() => model.data.threadContext(spec.threadId), [model, spec.threadId]);
  const [state, setState] = useState<Mounted | { owner: object; spec: LayoutApp; failed: true }>();
  const current = state?.owner === owner && state.spec === spec ? state : undefined;
  const mounted = current && !("failed" in current) ? current : undefined;
  const frame = useRef<HTMLIFrameElement>(null);
  const theme = context.customThemes?.frameTheme?.value ?? { theme: context.prefs.value.theme };
  useEffect(() => {
    if (!instance) return;
    let live = true;
    let session: string | undefined;
    const retire = (id: string) => void model.data.operations.retireLayoutApp(thread, spec.name, id, instance);
    const failed = () => setState({owner, spec, failed: true});
    // Keep the launch receipt alive: a removed slot must retire a late session too.
    void model.data.operations.openLayoutApp(thread, spec.name, spec.params, {selectedInstance: instance}).then(out => {
      if (!out.ok) {
        if (live && owner === peekOwnerScope(model.data)) failed();
        return;
      }
      const {name, title, thread: returned, url, params, page} = out.value;
      const match = typeof url === "string" ? /^\/a\/([a-f0-9]{32})\/index\.html$/.exec(url) : null;
      if (match) session = match[1]!;
      if (!live || owner !== peekOwnerScope(model.data) || !session || typeof url !== "string" || name !== spec.name || returned !== thread.threadId || page !== false || typeof title !== "string" || !params || typeof params !== "object" || Array.isArray(params)) {
        if (session) { retire(session); session = undefined; }
        if (live && owner === peekOwnerScope(model.data)) failed();
        return;
      }
      setState({owner, spec, title, url, session, params});
    });
    return () => { live = false; if (session) retire(session); };
  }, [model, thread, instance, owner, spec]);

  const cancel = useMemo(() => new Cancel(), [mounted]);
  useLayoutEffect(() => () => cancel.cancel(), [cancel]);
  useFrameMessages(theme, function* () {
    const target = frame.current;
    if (!target || !mounted || !instance) return;
    yield {
      frame: target, params: mounted.params,
      screen: () => model.appScreen(narrow),
      current: () => !cancel.cancelled && frame.current === target && owner === peekOwnerScope(model.data),
      call: async (op, args) => {
        const out = await model.data.operations.callLayoutApp(thread, spec.name, mounted.session, op, args, {
          cancel, selectedInstance: instance, waits: op === "data.wait" || op === "events.wait",
        });
        return out.ok ? {ok: out.value.ok, result: out.value.result, error: out.value.error} : {ok: false, error: out.error};
      },
      report: () => {
        void model.data.operations.retireLayoutApp(thread, spec.name, mounted.session, instance);
        setState({owner, spec, failed: true});
      },
    };
  }, [mounted]);

  return <CompactApp label={spec.name} height={spec.height}>
    {mounted ? <AppFrame title={mounted.title} url={mounted.url} hidden={false} frameRef={frame} />
      : <Notice tone={!instance || current ? "wait" : undefined}>{t(!instance || current ? "layout.appUnavailable" : "common.loading")}</Notice>}
  </CompactApp>;
}

import type { ComponentChildren } from "preact";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Cancel } from "../../../data/src";
import { type DesignContext } from "../../../ui-core/src";
import type { LayoutApp } from "../../../ui-core/src/layout";
import { CompactApp } from "../system/components";
import { AppFrame } from "../system/components/AppFrame";
import { Button } from "../system/components/Button";
import { QuestionSample } from "../system/components/QuestionCard";
import { SectionLayoutContext } from "../system/components/SectionNav";
import { Notice } from "../system/components/Notice";
import { running } from "../system/connection-status";
import { useFrameMessages } from "./app-frame-relay";
import { ownerScope, peekOwnerScope, scopeInfo } from "../../../ui-core/src/owner-connection";

/** An App of one Thread, named, or by the folder of a link to it (resolved to that Thread's registration). */
export type EmbeddedLaunch = { readonly threadId: string; readonly params: Readonly<Record<string, string>> } & ({ readonly name: string } | { readonly folder: string });
type Page = { owner: object; name: string; title: string; url: string; session: string; params: object; ended?: true };
type Settled = { launch: EmbeddedLaunch; tries: number; owner: object; page?: Page | undefined; refused?: "scope" | "failed" };

/**
 * The one embedded App host: a layout slot and a question's sample launch, check, relay and retire here. They differ
 * only once a launch has ended: a slot launches again with the next connection; a sample keeps its page and offers
 * Reopen on its name line, and launches only while it has no `idle` content (Studio issue 743).
 */
export function EmbeddedAppHost({ context, launch, slot, sample }: { context: DesignContext; launch: EmbeddedLaunch; slot?: LayoutApp["height"]; sample?: { name: ComponentChildren; idle?: ComponentChildren; narrow?: boolean | undefined } }) {
  const { model } = context;
  const narrow = !!useContext(SectionLayoutContext)?.narrow;
  const t = model.t.value;
  const owner = ownerScope(model.data);
  const instance = scopeInfo(owner)?.instance_id;
  const thread = useMemo(() => model.data.threadContext(launch.threadId), [model, launch.threadId]);
  const [tries, setTries] = useState(0);
  const [state, setState] = useState<Settled>();
  const latest = useRef(state);
  latest.current = state;
  const current = state?.launch === launch && (sample || state.owner === owner) ? state : undefined;
  const mounted = current?.page;
  const ended = !!mounted && (!!mounted.ended || mounted.owner !== owner);
  const refused = current?.tries === tries && !mounted ? current.refused : undefined;
  const frame = useRef<HTMLIFrameElement>(null);
  const theme = context.customThemes?.frameTheme?.value ?? { theme: context.prefs.value.theme };
  const idle = sample?.idle !== undefined;
  useEffect(() => {
    const was = latest.current;
    if (!instance || idle || was?.launch === launch && was.tries === tries && (sample || was.owner === owner)) return;
    let live = true;
    let session: string | undefined, name = "name" in launch ? launch.name : undefined;
    const cancel = new Cancel();
    const retire = (id: string) => void model.data.operations.retireLayoutApp(thread, name!, id, instance);
    // A failed new launch keeps a sample's shown page, ended.
    const settle = (next: { page?: Page; refused?: Settled["refused"] }) => {
      if (live && owner === peekOwnerScope(model.data)) setState(prior => ({ launch, tries, owner, refused: next.refused,
        page: next.page ?? (sample && prior?.launch === launch && prior.page ? { ...prior.page, ended: true } : undefined) }));
    };
    void (async () => {
      if (name === undefined && "folder" in launch) {
        const found = await model.apps.resolveLink(launch.folder, cancel);
        name = found.kind === "unique" ? found.target.name : found.kind === "duplicate" ? found.candidates.find(app => app.thread === thread.threadId)?.name : undefined;
        if (name === undefined) return settle({ refused: found.kind === "duplicate" ? "scope" : "failed" });
      }
      // Keep the launch receipt alive: a removed slot must retire a late session too.
      const out = await model.data.operations.openLayoutApp(thread, name!, launch.params, {selectedInstance: instance});
      if (!out.ok) return settle({ refused: out.error.kind === "owner" && out.error.code === "app_scope" ? "scope" : "failed" });
      const {name: opened, title, thread: returned, url, params, page} = out.value;
      const match = typeof url === "string" ? /^\/a\/([a-f0-9]{32})\/index\.html$/.exec(url) : null;
      if (match) session = match[1]!;
      if (!live || owner !== peekOwnerScope(model.data) || !session || typeof url !== "string" || opened !== name || returned !== thread.threadId || page !== false || typeof title !== "string" || !params || typeof params !== "object" || Array.isArray(params)) {
        if (session) { retire(session); session = undefined; }
        return settle({ refused: "failed" });
      }
      settle({ page: {owner, name: name!, title, url, session, params} });
    })();
    return () => { live = false; cancel.cancel(); if (session) retire(session); };
  }, [model, thread, instance, owner, launch, tries, idle]);

  const end = (page: Page) => setState(prior => prior?.page === page ? { ...prior, page: { ...page, ended: true } } : prior);
  const cancel = useMemo(() => new Cancel(), [mounted]);
  useLayoutEffect(() => () => cancel.cancel(), [cancel]);
  useFrameMessages(theme, function* () {
    const target = frame.current;
    if (!target || !mounted || !instance) return;
    yield {
      frame: target, params: mounted.params,
      screen: () => model.appScreen(narrow),
      current: () => !cancel.cancelled && frame.current === target && mounted.owner === peekOwnerScope(model.data),
      call: async (op, args) => {
        const out = await model.data.operations.callLayoutApp(thread, mounted.name, mounted.session, op, args, {
          cancel, selectedInstance: instance, waits: op === "data.wait" || op === "events.wait",
        });
        if (sample && out.ok && (out.value.error as { code?: unknown } | undefined)?.code === "app_scope") end(mounted);
        return out.ok ? {ok: out.value.ok, result: out.value.result, error: out.value.error} : {ok: false, error: out.error};
      },
      report: () => {
        void model.data.operations.retireLayoutApp(thread, mounted.name, mounted.session, instance);
        if (sample) end(mounted); else setState({launch, tries, owner, refused: "failed"});
      },
    };
  }, [mounted]);

  const page = mounted && <AppFrame title={mounted.title} url={mounted.url} hidden={false} frameRef={frame} />;
  if (!sample) return <CompactApp label={"name" in launch ? launch.name : launch.folder} height={slot ?? "compact"}>
    {page || <Notice tone={!instance || current ? "wait" : undefined}>{t(!instance || current ? "layout.appUnavailable" : "common.loading")}</Notice>}
  </CompactApp>;
  const again = () => setTries(count => count + 1);
  return <QuestionSample name={sample.name} narrow={sample.narrow} act={ended ? <Button variant="ghost" state={state?.tries !== tries ? running(t("apps.standaloneLoading")) : undefined} onClick={again}>{t("apps.reopenTab")}</Button> : undefined}>
    {sample.idle ?? (page || (refused ? <><p>{t("apps.linkMissing")}</p>{refused === "failed" && <Button variant="retry" onClick={again}>{t("action.retry")}</Button>}</> : <p>{t("apps.standaloneLoading")}</p>))}
  </QuestionSample>;
}

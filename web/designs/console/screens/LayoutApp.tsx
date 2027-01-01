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
type Page = { owner: object; instance: string; name: string; title: string; url: string; session: string; params: object };
/** What the host shows: no page yet (maybe refused), or a page, ended, or with a reopen pressed on the connection `reopen`. */
type Shown = { launch: EmbeddedLaunch; page?: Page; ended?: true; reopen?: object; refused?: { why: "scope" | "failed"; owner: object } };

/**
 * The one embedded App host: a layout slot and a question's sample launch, check, relay and retire here. A slot is
 * loading, live or refused and launches again with each connection. A sample (Studio issue 743) is loading, refused,
 * live, ended or reopening: a refusal or an ended page stays over a lost connection, an ended page's calls are not
 * relayed, and only the person's Retry or Reopen launches again.
 */
export function EmbeddedAppHost({ context, launch, slot, sample }: { context: DesignContext; launch: EmbeddedLaunch; slot?: LayoutApp["height"]; sample?: { name: ComponentChildren; idle?: ComponentChildren; narrow?: boolean | undefined } }) {
  const { model } = context;
  const narrow = !!useContext(SectionLayoutContext)?.narrow;
  const t = model.t.value;
  const owner = ownerScope(model.data);
  const instance = scopeInfo(owner)?.instance_id;
  const thread = useMemo(() => model.data.threadContext(launch.threadId), [model, launch.threadId]);
  const [state, setState] = useState<Shown>();
  const shown = state?.launch === launch ? state : undefined;
  const mounted = shown?.page && (sample || shown.page.owner === owner) ? shown.page : undefined;
  const refused = !mounted && shown?.refused && (sample || shown.refused.owner === owner) ? shown.refused.why : undefined;
  const phase = !mounted ? refused ? "refused" : "loading" : !shown!.ended && mounted.owner === owner ? "live" : shown!.reopen === owner ? "reopening" : "ended";
  // The connection an attempt belongs to: a loading host's, or the one its Reopen was pressed on.
  const attempt = !instance || sample?.idle !== undefined ? undefined : phase === "loading" || phase === "reopening" ? owner : undefined;
  const frame = useRef<HTMLIFrameElement>(null);
  const theme = context.customThemes?.frameTheme?.value ?? { theme: context.prefs.value.theme };
  useEffect(() => {
    if (!attempt || !instance) return;
    let live = true;
    let session: string | undefined, name = "name" in launch ? launch.name : undefined, folderKey: string | undefined;
    const cancel = new Cancel();
    const now = () => live && attempt === peekOwnerScope(model.data);
    const retire = (id: string) => void model.data.operations.retireLayoutApp(thread, name!, id, instance);
    // A refused Reopen ends the shown page again; a refused load shows why.
    const refuse = (why: "scope" | "failed") => now() && setState(prior => sample && prior?.launch === launch && prior.page
      ? { launch, page: prior.page, ended: true } : { launch, refused: { why, owner: attempt } });
    void (async () => {
      if (name === undefined && "folder" in launch) {
        const found = await model.apps.resolveLink(launch.folder, cancel);
        const target = found.kind === "unique" ? found.target : found.kind === "duplicate" ? found.candidates.find(app => app.thread === thread.threadId) : undefined;
        if (!now()) return;
        if (!target) return refuse(found.kind === "duplicate" ? "scope" : "failed");
        ({ name, folderKey } = target);
      }
      // Keep the launch receipt alive: an attempt that is over retires a late session too.
      const out = await model.data.operations.openLayoutApp(thread, name!, launch.params, {selectedInstance: instance}, folderKey);
      if (!out.ok) return refuse(out.error.kind === "owner" && out.error.code === "app_scope" ? "scope" : "failed");
      const {name: opened, title, thread: returned, url, params, page} = out.value;
      const match = typeof url === "string" ? /^\/a\/([a-f0-9]{32})\/index\.html$/.exec(url) : null;
      if (match) session = match[1]!;
      if (!now() || !session || typeof url !== "string" || opened !== name || returned !== thread.threadId || page !== false || typeof title !== "string" || !params || typeof params !== "object" || Array.isArray(params)) {
        if (session) { retire(session); session = undefined; }
        return refuse("failed");
      }
      setState({ launch, page: {owner: attempt, instance, name: name!, title, url, session, params} });
      session = undefined;
    })();
    return () => { live = false; cancel.cancel(); if (session) retire(session); };
  }, [model, thread, instance, attempt, launch]);
  // A page's session is retired when the page leaves, while its connection stands; else it ended with it.
  useEffect(() => mounted && (() => { if (mounted.owner === peekOwnerScope(model.data)) void model.data.operations.retireLayoutApp(thread, mounted.name, mounted.session, mounted.instance); }), [mounted]);

  const relayed = phase === "live" ? mounted : undefined;
  const end = (page: Page) => setState(prior => prior?.page === page ? { launch: prior.launch, page, ended: true } : prior);
  const cancel = useMemo(() => new Cancel(), [relayed]);
  useLayoutEffect(() => () => cancel.cancel(), [cancel]);
  useFrameMessages(theme, function* () {
    const target = frame.current;
    if (!target || !relayed) return;
    yield {
      frame: target, params: relayed.params,
      screen: () => model.appScreen(narrow),
      openQuestion: id => model.openInboxQuestion(id),
      current: () => !cancel.cancelled && frame.current === target && relayed.owner === peekOwnerScope(model.data),
      call: async (op, args) => {
        const out = await model.data.operations.callLayoutApp(thread, relayed.name, relayed.session, op, args, {
          cancel, selectedInstance: relayed.instance, waits: op === "data.wait" || op === "events.wait",
        });
        if (sample && out.ok && (out.value.error as { code?: unknown } | undefined)?.code === "app_scope") end(relayed);
        return out.ok ? {ok: out.value.ok, result: out.value.result, error: out.value.error} : {ok: false, error: out.error};
      },
      report: () => {
        void model.data.operations.retireLayoutApp(thread, relayed.name, relayed.session, relayed.instance);
        if (sample) end(relayed); else setState({launch, refused: {why: "failed", owner: relayed.owner}});
      },
    };
  }, [relayed]);

  const page = mounted && <AppFrame title={mounted.title} url={mounted.url} hidden={false} frameRef={frame} />;
  if (!sample) return <CompactApp label={"name" in launch ? launch.name : launch.folder} height={slot ?? "compact"}>
    {page || <Notice tone={!instance || refused ? "wait" : undefined}>{t(!instance || refused ? "layout.appUnavailable" : "common.loading")}</Notice>}
  </CompactApp>;
  const reopen = () => setState(prior => prior?.page && { launch: prior.launch, page: prior.page, ended: true, reopen: owner });
  return <QuestionSample name={sample.name} narrow={sample.narrow} act={phase === "ended" || phase === "reopening" ? <Button variant="ghost" state={phase === "reopening" ? running(t("apps.standaloneLoading")) : undefined} onClick={reopen}>{t("apps.reopenTab")}</Button> : undefined}>
    {sample.idle ?? (page || (refused ? <><p>{t("apps.linkMissing")}</p>{refused === "failed" && <Button variant="retry" onClick={() => setState(undefined)}>{t("action.retry")}</Button>}</> : <p>{t("apps.standaloneLoading")}</p>))}
  </QuestionSample>;
}

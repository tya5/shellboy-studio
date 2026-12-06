import { useCallback, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Cancel } from "../../../data/src";
import type { AppModel } from "../../../ui-core/src";
import type { AppLinkOwner, AppLinkTarget } from "../../../ui-core/src/apps";
import { parsePortableAppLink } from "../../../ui-core/src/app-launch-route";
import { Button } from "../system/components/Button";
import { MessageAppLinks } from "../system/components/Message";

type Apps = Pick<AppModel["apps"], "resolveLink" | "openResolvedLink">;
type Resolution = Awaited<ReturnType<Apps["resolveLink"]>>;
type LinkModel = Pick<AppModel, "t" | "selectedId" | "navigate"> & { data: Pick<AppModel["data"], "owner">; apps: Apps };

export function ConversationAppLinks({ model, children }: { model: LinkModel; children: ComponentChildren }) {
  const renderLink = useCallback((href: string, label: ComponentChildren) => <ConversationAppLink model={model} href={href}>{label}</ConversationAppLink>, [model]);
  return <MessageAppLinks.Provider value={renderLink}>{children}</MessageAppLinks.Provider>;
}

function ConversationAppLink({ model, href, children }: { model: LinkModel; href: string; children: ComponentChildren }) {
  const owner = model.data.owner.value;
  const thread = model.selectedId.value;
  const t = model.t.value;
  const link = parsePortableAppLink(href);
  const pending = useRef<Cancel>();
  const button = useRef<HTMLButtonElement>(null);
  const [publication, publish] = useState<{ href: string; thread: typeof thread; owner: typeof owner; result: Resolution }>();
  const [action, setAction] = useState<{ cancel: Cancel; scope: typeof owner; thread: typeof thread; href: string; busy?: boolean; error?: string }>();
  useLayoutEffect(() => () => { pending.current?.cancel(); pending.current = undefined; }, [model, href, owner, thread]);
  if (!link) return <span>{children} ({t("apps.linkInvalid")})</span>;
  const scoped = (fact: { href: string; thread: typeof thread }) => fact.href === href && fact.thread === thread;
  const result = publication && scoped(publication) && publication.owner === owner ? publication.result : undefined;
  const attempt = action && scoped(action) && action.scope === owner ? action : undefined;
  const current = (cancel: Cancel) => pending.current === cancel && !cancel.cancelled && model.data.owner.peek() === owner && model.selectedId.peek() === thread;
  const show = (result: Resolution) => publish({ href, owner, thread, result });
  const transition = (cancel: Cancel, next: { busy?: boolean; error?: string }) => setAction({ cancel, href, scope: owner, thread, ...next });
  const launch = async (launchOwner: AppLinkOwner, target: AppLinkTarget, cancel: Cancel) => {
    const outcome = await model.apps.openResolvedLink(launchOwner, target, link.values, cancel);
    if (!current(cancel)) return;
    if (outcome.kind === "accepted") model.navigate({ view: "apps", appName: outcome.tab.name, appQuery: outcome.tab.query });
    else if (outcome.kind === "refused") {
      if (outcome.refusal.expiredLink) {
        button.current?.focus();
        show({ kind: "retired" });
      }
      transition(cancel, { error: outcome.refusal.expiredLink ? t("apps.linkExpired") : outcome.refusal.message });
    }
  };
  const run = (work: (cancel: Cancel) => Promise<void>) => {
    if (pending.current) return;
    const cancel = new Cancel();
    pending.current = cancel;
    transition(cancel, { busy: true });
    void work(cancel).finally(() => {
      if (pending.current !== cancel) return;
      pending.current = undefined;
      setAction(previous => previous?.cancel === cancel && previous.busy ? undefined : previous);
    });
  };
  const resolve = () => run(async cancel => {
    const found = await model.apps.resolveLink(link.folder, cancel);
    if (!current(cancel)) return;
    show(found);
    if (found.kind === "unique") await launch(found.owner, found.target, cancel);
  });
  const values = Object.entries(link.values).map(([key, value]) => `${key}=${value}`);
  const feedback = attempt?.error ?? (attempt?.busy ? t("apps.linkResolving") : result?.kind === "missing" ? t("apps.linkMissing")
    : result?.kind === "duplicate" ? t("apps.linkDuplicate") : result?.kind === "disconnected" ? t("activity.actionDisconnected")
    : result?.kind === "failed" ? result.message : undefined);
  return <span><Button buttonRef={button} variant="ghost" aria-busy={attempt?.busy} onClick={resolve}>
    {children} ({[link.folder, ...values].join(" / ")})</Button>
    {feedback && <span role={attempt?.error ? "alert" : "status"}> {feedback}</span>}
    {result?.kind === "duplicate" && result.candidates.map(candidate => <Button key={candidate.name} variant="ghost"
      aria-busy={attempt?.busy} onClick={() => { if (result.owner === model.data.owner.peek() && model.selectedId.peek() === thread) run(cancel => launch(result.owner, candidate, cancel)); }}>
      {candidate.title} ({candidate.thread} / {candidate.name})</Button>)}</span>;
}

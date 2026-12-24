import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Cancel } from "../../../data/src";
import type { AppModel } from "../../../ui-core/src";
import type { AppLinkOwner, AppLinkTarget, LaunchSettlement } from "../../../ui-core/src/apps";
import { parsePortableAppLink } from "../../../ui-core/src/app-launch-route";
import { Button } from "../system/components/Button";
import { MessageAppLinks } from "../system/components/Message";
import { ownerScope, peekOwnerScope, type OwnerSource } from "../../../ui-core/src/owner-connection";
import { type ControlState, running } from "../system/connection-status";

type Apps = Pick<AppModel["apps"], "resolveLink" | "openResolvedLink">;
type Resolution = Awaited<ReturnType<Apps["resolveLink"]>>;
type LinkModel = Pick<AppModel, "t" | "selectedId" | "navigate"> & { data: OwnerSource; apps: Apps };

type LinkCommands = {
  resolve(folder: string, cancel: Cancel, accept: (result: Resolution) => void): void;
  launch(owner: AppLinkOwner, target: AppLinkTarget, values: Readonly<Record<string, string>>, cancel: Cancel, accept: (result: LaunchSettlement) => void): void;
};
type LinkViewModel = Omit<LinkModel, "apps">;

export function ConversationAppLinks({ model, children }: { model: LinkModel; children: ComponentChildren }) {
  const commands = useMemo<LinkCommands>(() => ({
    resolve: (folder, cancel, accept) => { void model.apps.resolveLink(folder, cancel).then(accept); },
    launch: (owner, target, values, cancel, accept) => { void model.apps.openResolvedLink(owner, target, values, cancel).then(accept); },
  }), [model]);
  return <ConversationAppLinkBinding model={model} commands={commands}>{children}</ConversationAppLinkBinding>;
}

export function ConversationAppLinkBinding({ model, commands, children }: { model: LinkViewModel; commands: LinkCommands; children: ComponentChildren }) {
  const renderLink = useCallback((href: string, label: ComponentChildren) => <ConversationAppLink model={model} commands={commands} href={href}>{label}</ConversationAppLink>, [model, commands]);
  return <MessageAppLinks.Provider value={renderLink}>{children}</MessageAppLinks.Provider>;
}

function AppChoice({ label, state, onSelect, returnFocus }: { label: string; state?: ControlState | undefined; onSelect: () => void; returnFocus: () => void }) {
  const choice = useRef<HTMLButtonElement | null>(null);
  const bindChoice = useCallback((node: HTMLButtonElement | null) => {
    if (!node && choice.current === document.activeElement) returnFocus();
    choice.current = node;
  }, [returnFocus]);
  return <Button buttonRef={bindChoice} variant="ghost" state={state} onClick={onSelect}>{label}</Button>;
}

function ConversationAppLink({ model, commands, href, children }: { model: LinkViewModel; commands: LinkCommands; href: string; children: ComponentChildren }) {
  const owner = ownerScope(model.data);
  const thread = model.selectedId.value;
  const t = model.t.value;
  const link = parsePortableAppLink(href);
  const pending = useRef<Cancel>();
  const button = useRef<HTMLButtonElement>(null);
  const returnFocus = useCallback(() => { if (button.current?.isConnected) button.current.focus(); }, []);
  const [publication, publish] = useState<{ href: string; thread: typeof thread; owner: typeof owner; result: Resolution }>();
  const [action, setAction] = useState<{ cancel: Cancel; scope: typeof owner; thread: typeof thread; href: string; busy?: boolean; error?: string }>();
  useLayoutEffect(() => () => { pending.current?.cancel(); pending.current = undefined; }, [model, href, owner, thread]);
  if (!link) return <span>{children} ({t("apps.linkInvalid")})</span>;
  const scoped = (fact: { href: string; thread: typeof thread }) => fact.href === href && fact.thread === thread;
  const result = publication && scoped(publication) && publication.owner === owner ? publication.result : undefined;
  const attempt = action && scoped(action) && action.scope === owner ? action : undefined;
  const current = (cancel: Cancel) => pending.current === cancel && !cancel.cancelled && peekOwnerScope(model.data) === owner && model.selectedId.peek() === thread;
  const show = (result: Resolution) => publish({ href, owner, thread, result });
  const transition = (cancel: Cancel, next: { busy?: boolean; error?: string }) => setAction({ cancel, href, scope: owner, thread, ...next });
  const finish = (cancel: Cancel) => {
    if (pending.current !== cancel) return;
    pending.current = undefined;
    setAction(previous => previous?.cancel === cancel && previous.busy ? undefined : previous);
  };
  const launch = (launchOwner: AppLinkOwner, target: AppLinkTarget, cancel: Cancel) => {
    commands.launch(launchOwner, target, link.values, cancel, outcome => {
      if (!current(cancel)) return;
      if (outcome.kind === "accepted") model.navigate({ view: "apps", appName: outcome.tab.name, appQuery: outcome.tab.query });
      else if (outcome.kind === "refused") {
        if (outcome.refusal.expiredLink) show({ kind: "retired" });
        transition(cancel, { error: outcome.refusal.expiredLink ? t("apps.linkExpired") : outcome.refusal.message });
      }
      finish(cancel);
    });
  };
  const run = (work: (cancel: Cancel) => void) => {
    if (pending.current) return;
    const cancel = new Cancel();
    pending.current = cancel;
    transition(cancel, { busy: true });
    work(cancel);
  };
  const resolve = () => run(cancel => {
    commands.resolve(link.folder, cancel, found => {
      if (!current(cancel)) return;
      show(found);
      if (found.kind === "unique") launch(found.owner, found.target, cancel);
      else finish(cancel);
    });
  });
  // The link and its choices only dim while it resolves or launches (Studio issue 624).
  const resolving = attempt?.busy ? running(t("apps.linkResolving")) : undefined;
  const values = Object.entries(link.values).map(([key, value]) => `${key}=${value}`);
  const feedback = attempt?.error ?? (attempt?.busy ? t("apps.linkResolving") : result?.kind === "missing" ? t("apps.linkMissing")
    : result?.kind === "duplicate" ? t("apps.linkDuplicate") : result?.kind === "disconnected" ? t("activity.actionDisconnected")
    : result?.kind === "failed" ? result.message : undefined);
  return <span><Button buttonRef={button} variant="ghost" state={resolving} onClick={resolve}>
    {children} ({[link.folder, ...values].join(" / ")})</Button>
    {feedback && <span role={attempt?.error ? "alert" : "status"}> {feedback}</span>}
    {result?.kind === "duplicate" && result.candidates.map(candidate => <AppChoice key={JSON.stringify([candidate.name, candidate.folderKey])}
      label={`${candidate.title} (${candidate.thread} / ${candidate.name})`} state={resolving} returnFocus={returnFocus}
      onSelect={() => { if (result.owner === peekOwnerScope(model.data) && model.selectedId.peek() === thread) run(cancel => launch(result.owner, candidate, cancel)); }} />)}</span>;
}

import { MountedConversation } from "./conversation-host";
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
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
type LinkModel = Pick<AppModel, "t" | "captureAppPlacement"> & { data: OwnerSource; apps: Apps };

type LinkCommands = {
  resolve(folder: string, cancel: Cancel, accept: (result: Resolution) => void): void;
  launch(owner: AppLinkOwner, target: AppLinkTarget, values: Readonly<Record<string, string>>, cancel: Cancel, admit: () => boolean, accept: (result: LaunchSettlement) => void): void;
};
type LinkLifetime = Pick<NonNullable<AppModel["binding"]["value"]>, "capture"> & { threadId?: string };
type LinkViewModel = Omit<LinkModel, "apps">;

/** `lifetime`: a place outside a Conversation (a question card) names its own; a pending link ends with its own unmount. */
export function ConversationAppLinks({ model, lifetime, children }: { model: LinkModel; lifetime?: LinkLifetime; children: ComponentChildren }) {
  const mounted = useContext(MountedConversation), binding = lifetime ?? mounted;
  const commands = useMemo<LinkCommands>(() => ({
    resolve: (folder, cancel, accept) => { void model.apps.resolveLink(folder, cancel).then(accept); },
    launch: (owner, target, values, cancel, admit, accept) => { void model.apps.openResolvedLink(owner, target, values, cancel, admit).then(accept); },
  }), [model]);
  return <ConversationAppLinkBinding model={model} binding={binding} commands={commands}>{children}</ConversationAppLinkBinding>;
}

export function ConversationAppLinkBinding({ model, binding, commands, children }: { model: LinkViewModel; binding?: LinkLifetime; commands: LinkCommands; children: ComponentChildren }) {
  const renderLink = useCallback((href: string, label: ComponentChildren) => <ConversationAppLink model={model} binding={binding} commands={commands} href={href}>{label}</ConversationAppLink>, [model, binding, commands]);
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

function ConversationAppLink({ model, binding, commands, href, children }: { model: LinkViewModel; binding?: LinkLifetime; commands: LinkCommands; href: string; children: ComponentChildren }) {
  const owner = ownerScope(model.data);
  const t = model.t.value;
  const link = parsePortableAppLink(href);
  const pending = useRef<Cancel>();
  const button = useRef<HTMLButtonElement>(null);
  const returnFocus = useCallback(() => { if (button.current?.isConnected) button.current.focus(); }, []);
  const [publication, publish] = useState<{ href: string; binding: typeof binding; owner: typeof owner; result: Resolution }>();
  const [action, setAction] = useState<{ cancel: Cancel; scope: typeof owner; binding: typeof binding; href: string; busy?: boolean; error?: string }>();
  useLayoutEffect(() => () => { pending.current?.cancel(); pending.current = undefined; }, [model, href, owner, binding]);
  if (!link) return <span>{children} ({t("apps.linkInvalid")})</span>;
  const scoped = (fact: { href: string; binding: typeof binding }) => fact.href === href && fact.binding === binding;
  const result = publication && scoped(publication) && publication.owner === owner ? publication.result : undefined;
  const attempt = action && scoped(action) && action.scope === owner ? action : undefined;
  const lifetime = useRef<() => boolean>();
  const current = (cancel: Cancel) => pending.current === cancel && !cancel.cancelled && lifetime.current?.();
  const show = (result: Resolution) => publish({ href, owner, binding, result });
  const transition = (cancel: Cancel, next: { busy?: boolean; error?: string }) => setAction({ cancel, href, scope: owner, binding, ...next });
  const finish = (cancel: Cancel) => {
    if (pending.current !== cancel) return;
    pending.current = undefined;
    setAction(previous => previous?.cancel === cancel && previous.busy ? undefined : previous);
  };
  const placement = useRef<ReturnType<LinkViewModel["captureAppPlacement"]>>();
  const launch = (launchOwner: AppLinkOwner, target: AppLinkTarget, cancel: Cancel) => {
    const place = placement.current!;
    commands.launch(launchOwner, target, link.values, cancel, place.holds, outcome => {
      if (!current(cancel)) return;
      if (outcome.kind === "accepted") place.place(outcome.tab);
      else if (outcome.kind === "refused") {
        if (outcome.refusal.expiredLink) show({ kind: "retired" });
        transition(cancel, { error: outcome.refusal.expiredLink ? t("apps.linkExpired") : outcome.refusal.message });
      }
      finish(cancel);
    });
  };
  const run = (work: (cancel: Cancel) => void) => {
    if (pending.current) return;
    const live = binding?.capture(() => peekOwnerScope(model.data) === owner);
    if (!live?.()) return;
    const cancel = new Cancel();
    lifetime.current = live;
    // The press decides where the App goes: this Thread's pane, while it still shows this Thread.
    placement.current = model.captureAppPlacement(binding?.threadId);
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
    <span>{children} ({[link.folder, ...values].join(" / ")})</span></Button>
    {feedback && <span role={attempt?.error ? "alert" : "status"}> {feedback}</span>}
    {result?.kind === "duplicate" && result.candidates.map(candidate => <AppChoice key={JSON.stringify([candidate.name, candidate.folderKey])}
      label={`${candidate.title} (${candidate.thread} / ${candidate.name})`} state={resolving} returnFocus={returnFocus}
      onSelect={() => { if (result.owner === peekOwnerScope(model.data)) run(cancel => launch(result.owner, candidate, cancel)); }} />)}</span>;
}

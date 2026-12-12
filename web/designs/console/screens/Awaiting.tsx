import { batch } from "@preact/signals-core";
import { useEffect, useState } from "preact/hooks";
import type { OwnerContext, ThreadContext } from "../../../data/src/owner-context";
import { pageContinuationBlock } from "../../../data/src/page-run";
import type { ShellboyData } from "../../../data/src/store";
import type { DesignContext } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { Disclosure } from "../system/components/Disclosure";
import { ListRow } from "../system/components/ListRow";
import { Section, SectionBody } from "../system/components/Section";

interface AwaitingBinding {
  owner: OwnerContext;
  label: string;
  data?: ShellboyData;
  signInNeeded?: boolean;
  refresh?(): void;
  open(thread: ThreadContext): void;
}
type Translate = DesignContext["model"]["t"]["value"];

export function AwaitingSection({ binding, t }: { binding: AwaitingBinding; t: Translate }) {
  const { owner, label, refresh, signInNeeded } = binding;
  const data = binding.data?.ownerContext === owner ? binding.data : undefined;
  useEffect(() => {
    const demand = data?.trackAwaitingHuman();
    return () => demand?.close();
  }, [data]);
  const page = data?.awaitingHuman.state.value;
  const unavailable = !!page?.error || page?.transportReady === false;
  const busy = !!page?.loading;
  const block = page ? pageContinuationBlock(page) : undefined;
  const status = signInNeeded ? t("owners.signIn") : unavailable ? t("owners.unavailable")
    : !page?.loaded ? t("common.loadingRows") : page.emptyAllowed ? t("owners.awaitingEmpty") : undefined;
  return <Section title={label} headingStatus={status} compactActions actions={refresh &&
    <Button variant="ghost" disabled={busy} aria-busy={page?.refreshing || undefined} onClick={refresh}>{t("owners.refreshNamed", { owner: label })}</Button>}>
    <SectionBody>
      {!signInNeeded && !unavailable && page?.items.map(row => <ListRow key={row.thread_id} navigation id={row.thread_id}
        title={row.title || row.thread_id} subtitle={label} onSelect={() => { if (data) binding.open(data.threadContext(row.thread_id)); }} />)}
      {!signInNeeded && !unavailable && (page?.loadingMore || page?.cursor !== undefined) &&
        <Button variant="list-action" disabled={!!block} aria-busy={page?.loadingMore || undefined} onClick={() => void data?.awaitingHuman.more()}>
          {t("owners.moreNamed", { owner: label })}
        </Button>}
    </SectionBody>
  </Section>;
}

export function CombinedAwaiting({ bindings, t }: { bindings: readonly AwaitingBinding[]; t: Translate }) {
  return <>{bindings.map(binding => <AwaitingSection key={binding.owner.endpoint} binding={binding} t={t} />)}</>;
}

export function AwaitingPlacement({ context, close }: { context: DesignContext; close(): void }) {
  const [open, setOpen] = useState(false);
  const { model, owners } = context;
  const remote = owners?.remote.value;
  const t = model.t.value;
  if (!owners || !remote) return null;
  const data = owners.session.value?.data;
  const bindings: readonly AwaitingBinding[] = [
    { owner: model.data.ownerContext, label: t("owners.local"), data: model.data,
      open: thread => {
        if (!model.data.acceptedAwaitingThread(thread)) return;
        batch(() => { owners.select(); model.openThread(thread.threadId); });
        close();
      } },
    { owner: remote, label: new URL(remote.endpoint).host, data, signInNeeded: owners.signInNeeded.value,
      refresh: () => { const current = owners.session.peek()?.data; if (current) void current.awaitingHuman.refreshPrefix(); else owners.enableAwaiting(remote); },
      open: thread => { if (owners.openAwaiting(thread)) close(); } },
  ];
  return <Disclosure open={open} onToggle={event => {
    const next = event.currentTarget.open;
    if (next && !owners.signInNeeded.peek()) owners.enableAwaiting(remote);
    setOpen(next);
  }} touchTarget>
    <summary>{t("sidebar.needsYou")}</summary>
    {open && <CombinedAwaiting bindings={bindings} t={t} />}
  </Disclosure>;
}

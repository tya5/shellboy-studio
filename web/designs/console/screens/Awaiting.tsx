import { batch } from "@preact/signals-core";
import { useEffect, useState } from "preact/hooks";
import type { OwnerContext, ThreadContext } from "../../../data/src";
import { pageContinuationBlock } from "../../../data/src/page-run";
import type { ShellboyData } from "../../../data/src/store";
import type { DesignContext } from "../../../ui-core/src";
import { ThreadGroup } from "../system/components/ThreadGroup";
import { Section } from "../system/section/Section";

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
  const unavailable = page?.unavailable ?? false;
  const block = page ? pageContinuationBlock(page) : undefined;
  const state = signInNeeded ? "sign-in-needed" : unavailable ? "retained-unavailable" : !page?.loaded ? "loading" : page.emptyAllowed ? "empty" : "ready";
  return <Section t={t} subject={owner.endpoint} spec={{ title: label, state,
    headingAction: refresh ? { kind: "icon", icon: "action.refresh", compact: true, label: t("owners.refreshNamed", { owner: label }), disabled: !!(page?.refreshing || page?.loadingMore || page?.loading && !page.loaded), busy: page?.refreshing, run: refresh } : undefined,
    rows: (page?.items ?? []).map(row => ({ family: "list", id: row.thread_id, title: row.title || row.thread_id,
      mark: { kind: "icon", icon: "nav.conversation" }, line2: { left: { kind: "scope", name: label } },
      target: unavailable ? { kind: "none" } : { kind: "open", open: () => { if (data) binding.open(data.threadContext(row.thread_id)); } },
    })),
    more: !unavailable && page && (page.loadingMore || page.cursor !== undefined) ? { hidden: "unknown", owner: label,
      pending: page.loadingMore, blocked: block, open: () => { void data?.awaitingHuman.more(); } } : undefined,
  }} />;
}

export function CombinedAwaiting({ bindings, t }: { bindings: readonly AwaitingBinding[]; t: Translate }) {
  return <>{bindings.map(binding => <AwaitingSection key={binding.owner.endpoint} binding={binding} t={t} />)}</>;
}

export function AwaitingPlacement({ model, owners, local, remote, close }: {
  model: DesignContext["model"]; owners: NonNullable<DesignContext["owners"]>;
  local: OwnerContext; remote: OwnerContext; close(): void;
}) {
  const [open, setOpen] = useState(false);
  const t = model.t.value;
  const data = owners.session.value?.data;
  const bindings: readonly AwaitingBinding[] = [
    { owner: local, label: t("owners.local"), data: model.data,
      open: thread => {
        if (!model.data.acceptedAwaitingThread(thread)) return;
        batch(() => { owners.selectLocal(); model.openThread(thread.threadId); });
        close();
      } },
    { owner: remote, label: new URL(remote.endpoint).host, data, signInNeeded: owners.signInNeeded.value,
      refresh: () => owners.refreshAwaiting(remote),
      open: thread => { if (owners.openAwaiting(thread)) close(); } },
  ];
  const label = t("sidebar.needsYou");
  return <ThreadGroup label={label} count={undefined} fold={{ open,
    show: t("sidebar.expand"), hide: t("sidebar.collapse"),
    showLabel: t("sidebar.expandGroup", { name: label }), hideLabel: t("sidebar.collapseGroup", { name: label }),
    onToggle: () => {
      if (!open && !owners.signInNeeded.peek()) owners.enableAwaiting(remote);
      setOpen(!open);
    },
  }}>
    {open && <CombinedAwaiting bindings={bindings} t={t} />}
  </ThreadGroup>;
}

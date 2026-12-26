import { batch } from "@preact/signals-core";
import { useEffect, useId, useState } from "preact/hooks";
import type { OwnerContext, ThreadContext } from "../../../data/src";
import { pageContinuationBlock } from "../../../data/src/page-run";
import type { ScreenData } from "../../../ui-core/src/owner-connection";
import type { AppModel, DesignContext, Lang } from "../../../ui-core/src";
import type { EnrolledState } from "../../../ui-core/src/owner-switch";
import { ownerPageState } from "../../../ui-core/src/accepted-page";
import { projectThread, provenAwaitingTotal } from "../../../ui-core/src/threads";
import { ThreadGroup } from "../system/components/ThreadGroup";
import { countFact } from "../system/components/StableValue";
import { ownerStateView } from "../system/components/StatusMark";
import { HELD } from "../system/connection-status";
import { CONNECTION_STATUS_ID } from "./AppConnection";
import { flatOwnerRows, OwnerThreadList, type OwnerListAction } from "./OwnerThreadList";

interface AwaitingBinding {
  owner: OwnerContext;
  label: string;
  data?: ScreenData;
  signInNeeded?: boolean;
  /**
   * The enrolled Studio: its last answer, shown by the mark in its heading (this Studio's state is the status bar's), and its
   * Refresh, which also rechecks a denial (Studio issues 608, 654).
   */
  enrolled?: { state: EnrolledState; refresh(): void };
  open(thread: ThreadContext): void;
}
type Translate = DesignContext["model"]["t"]["value"];

/** One owner's Threads that wait for a person, under that owner's heading (Studio issue 654). */
export function AwaitingSection({ binding, t, lang, clock }: { binding: AwaitingBinding; t: Translate; lang: Lang; clock?: AppModel["coarseNow"] }) {
  const { owner, label, enrolled, signInNeeded } = binding;
  const [open, setOpen] = useState(true);
  const data = binding.data?.ownerContext === owner ? binding.data : undefined;
  useEffect(() => {
    const demand = data?.trackAwaitingHuman();
    return () => demand?.close();
  }, [data]);
  const stateId = useId();
  const page = data?.awaitingHuman.state.value;
  const state = ownerPageState(page, !!signInNeeded);
  const mark = enrolled ? ownerStateView(enrolled.state ?? (page?.unavailable ? "unavailable" : undefined), t, stateId) : undefined;
  // An unreachable page keeps its rows where they are; they open nothing, and the owner's state says why.
  const blockedBy = page?.unavailable ? mark ? stateId : CONNECTION_STATUS_ID : undefined;
  // The enrolled Refresh stands with or without a page: under sign-in it is the person's way back.
  const actions: OwnerListAction[] = [
    ...(!signInNeeded && page && (page.loadingMore || page.cursor !== undefined) ? [{ intent: "more" as const, busy: page.loadingMore && !blockedBy,
      blocked: blockedBy ? { kind: "unavailable" as const, by: blockedBy } : pageContinuationBlock(page) ? HELD : undefined, run: () => { if (!blockedBy) void data?.awaitingHuman.more(); } }] : []),
    ...(enrolled ? [{ intent: "refresh" as const, busy: !!page?.refreshing, run: enrolled.refresh }] : []),
  ];
  return <ThreadGroup level={2} label={label} verbatim={!!enrolled} ownerState={mark}
    fold={{ open, show: t("sidebar.expand"), hide: t("sidebar.collapse"), onToggle: () => setOpen(!open) }}>
    {open ? <OwnerThreadList value={{ t, lang, clock, present: projectThread, blockedBy,
      navigation: { kind: "command", open: id => { if (data && !blockedBy) binding.open(data.threadContext(id)); } },
      status: { loading: state === "loading", empty: state === "empty", filtered: false, note: signInNeeded ? "sign-in" : undefined },
      bands: [{ key: "rows", name: label, rows: flatOwnerRows(`awaiting:${owner.endpoint}`, signInNeeded ? [] : page?.items ?? []), actions }],
    }} /> : null}
  </ThreadGroup>;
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
      enrolled: { state: owners.state.value, refresh: () => owners.refreshAwaiting(remote) },
      open: thread => { if (owners.openAwaiting(thread)) { if (model.route.peek().view !== "conversation") model.showView("conversation"); close(); } } },
  ];
  // The band's total stands only while every owner's cut proves it (Studio issue 654).
  const total = provenAwaitingTotal(bindings.map(binding => {
    const page = binding.signInNeeded || binding.data?.ownerContext !== binding.owner ? undefined : binding.data.awaitingHuman.state.value;
    return page && { items: page.items, complete: !!page.loaded && page.cursor === undefined };
  }));
  const label = t("sidebar.needsYou");
  return <ThreadGroup level={1} label={label} count={countFact(total)} locale={model.lang.value} fold={{ open,
    show: t("sidebar.expand"), hide: t("sidebar.collapse"),
    onToggle: () => {
      if (!open && !owners.signInNeeded.peek()) owners.enableAwaiting(remote);
      setOpen(!open);
    },
  }}>
    {open && bindings.map(binding => <AwaitingSection key={binding.owner.endpoint} binding={binding} t={t} lang={model.lang.value} clock={model.coarseNow} />)}
  </ThreadGroup>;
}

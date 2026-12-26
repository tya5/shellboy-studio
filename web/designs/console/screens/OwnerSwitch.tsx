import type { OwnerContext } from "../../../data/src";
import { INDEX_RETENTION_REFUSAL } from "../../../data/src/store-index";
import type { DesignContext } from "../../../ui-core/src";
import { panelPageState } from "../../../ui-core/src/accepted-page";
import type { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { useEffect, useMemo, useState } from "preact/hooks";
import { Composer } from "../system/components/Composer";
import { Message } from "../system/components/Message";
import { UNAVAILABLE } from "../system/connection-status";
import { flatList } from "../../../data/src/store";
import type { ScreenData } from "../../../ui-core/src/owner-connection";
import { bandContinues, cutHeld, sidebarTree } from "../../../ui-core/src/sidebar";
import { projectThread } from "../../../ui-core/src/threads";
import { countFact } from "../system/components/StableValue";
import { OwnerThreadList, useChildReads, type OwnerListValue } from "./OwnerThreadList";
type RemoteProps = { context: DesignContext; owners: OwnerSwitch };

function statusLabel(t: DesignContext["model"]["t"]["value"], state: "loading" | "unavailable" | "sign_in_needed") {
  return t(state === "loading" ? "common.loadingRows" : state === "sign_in_needed" ? "owners.signIn" : "owners.unavailable");
}

/** The enrolled Studio's adapter: its session's accepted facts as one owner list value, read-only (Studio issue 654). */
export function EnrolledThreadList({ context, owners, owner, stateId, close }: RemoteProps & { owner: OwnerContext; stateId: string; close(): void }) {
  const session = owners.session.value;
  const data = session?.data.ownerContext === owner ? session.data : undefined;
  const denied = owners.signInNeeded.value;
  useEffect(() => {
    if (!denied && !data) owners.enableAwaiting(owner);
    const demand = data?.trackThreadList();
    return () => demand?.close();
  }, [owners, owner, data, denied]);
  const t = context.model.t.value, lang = context.model.lang.value;
  if (!data || denied) return <OwnerThreadList value={{ t, lang, present: projectThread, bands: [], navigation: { kind: "command", open() {} },
    status: { loading: !denied, empty: false, filtered: false, note: denied ? "sign-in" : undefined } }} />;
  return <EnrolledOwnerList key={data.ownerContext.endpoint} context={context} owners={owners} data={data} stateId={stateId} close={close} />;
}

function EnrolledOwnerList({ context, owners, data, stateId, close }: RemoteProps & { data: ScreenData; stateId: string; close(): void }) {
  const t = context.model.t.value;
  const list = data.listMembership.value;
  // Only a peer that reads trees gives roots, child pages and scoped totals; an older peer's list stays flat.
  const tree = list.filter?.enrolledRoots === true;
  useEffect(() => {
    if (!tree) return;
    const demand = data.trackAwaitingHuman();
    return () => demand.close();
  }, [data, tree]);
  const [closed, setClosed] = useState<readonly string[]>([]);
  const [open, setOpen] = useState<readonly string[]>([]);
  const selected = owners.selected.value === data.ownerContext ? owners.thread.value?.threadId : undefined;
  const pages = data.childMembership.value, totals = data.childTotals.value, awaiting = data.awaitingMembership.value;
  const pins = data.pinnedMembership.value, pinIds = data.pinnedThreadIds.value, pinSet = data.pinSetAccepted.value, archive = data.archiveMembership.value;
  const flat = !tree || flatList(list.filter);
  const allMore = bandContinues(list), archiveMore = bandContinues(archive);
  const { groups, demand, totalDemand } = useMemo(() => sidebarTree({ pages, totals, awaiting, ancestry: [], pins, pinIds, pinSet,
    listed: list.members ?? [], archived: archive.members ?? [], flat, selected, visible: true, closed, open,
    allMore, archiveMore }),
  [pages, totals, awaiting, pins, pinIds, pinSet, list.members, allMore, archive.members, archiveMore, flat, selected, closed, open]);
  useChildReads(data, demand, totalDemand);
  const unavailable = !!list.error || data.availability.value === "ownerDown";
  const shown = !!list.members?.length;
  const note = unavailable && !shown ? list.error === INDEX_RETENTION_REFUSAL ? "bounded" as const : "unavailable" as const : undefined;
  // Each accepted cut decides what its rows and More do, root and child pages apart (Studio issue 654); the heading's mark says why.
  const authority = owners.list.value;
  const blockedBy = authority.roots ? stateId : undefined;
  const toggle = (keys: readonly string[], key: string, add: boolean) => add ? [...keys.filter(item => item !== key), key] : keys.filter(item => item !== key);
  const value: OwnerListValue = { t, lang: context.model.lang.value, present: projectThread, selected, clock: context.model.coarseNow, blockedBy,
    status: { note, loading: !note && !list.loaded && list.loading, empty: !note && panelPageState(list, false) === "empty", filtered: false },
    navigation: { kind: "command", open: id => { if (owners.open(data.threadContext(id))) close(); } },
    tree: { scope: data, instance: data.sidebarOwner.value, requestPage: ({ parent, archiveMode }, action) => data.loadMoreParentChildren(data.threadContext(parent), archiveMode, action),
      heldBy: page => authority.pages.has(page) ? stateId : undefined, fold: (occurrence, add) => setOpen(keys => toggle(keys, occurrence, add)) },
    bands: note ? [] : groups.map(group => {
      const band = group.key === "archive" ? archive : list;
      const held = group.key === "archive" ? cutHeld(archive) : authority.roots;
      // Retry and Refresh are the band's own reads; More waits for its accepted cut and keeps its place while the cut is held.
      const action = band.action === "retry" || band.action === "refresh" ? band.action : band.action === "more" || held && group.partial ? "more" as const : undefined;
      const by = action === "more" && held ? stateId : undefined;
      return { key: group.key, count: band.loaded ? countFact({ count: group.count, exact: !group.partial }) : undefined, loading: !band.loaded && band.loading,
        open: group.open, fold: add => setClosed(keys => toggle(keys, group.key, add)), roots: group.roots,
        actions: group.open && group.key !== "pins" && action
          ? [{ intent: action, busy: band.actionBusy && !by, blocked: by ? { kind: "unavailable", by } : undefined,
            run: () => { if (!by) void data.readThreadListAction(group.key === "archive" ? "archive" : "main", action); } }] : [] };
    }) };
  return <OwnerThreadList value={value} />;
}

export function RemoteConversation({ context, owners }: RemoteProps) {
  const t = context.model.t.value, owner = owners.selected.value;
  if (!owner) return null;
  const label = new URL(owner.endpoint).host, thread = owners.thread.value, history = owners.session.value?.historyView.value;
  return <div class="convo" data-remote-owner="">
      <div class="scroll" data-remote-history="" aria-live="polite">
        {owners.signInNeeded.value ? <p role="status">{statusLabel(t, "sign_in_needed")}</p> : thread && history && <>
          {history.items.length ? history.items.map((item, i) => item.excerpt ? <Message key={item.node_id ?? i} bot={item.kind !== "user"} who={item.kind ?? label}
            text={item.excerpt} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} /> : null) : panelPageState(history, false) === "empty" && <p>{t("convo.empty")}</p>}
          {history.transportReady === false || history.error ? <p role="status">{statusLabel(t, "unavailable")}</p> : !history.loaded && <p role="status">{statusLabel(t, "loading")}</p>}
        </>}
      </div>
      <div class="dock"><Composer label={t("composer.label")} placeholder={t("owners.readOnly")} sendLabel={t("composer.send")} send={{ state: UNAVAILABLE }}
        disabledInput context={<span class="caption muted" data-composer-owner="">{label}</span>}
        stop={{ label: t("composer.stop"), disabledReason: t("owners.readOnly") }} /></div>
    </div>;
}

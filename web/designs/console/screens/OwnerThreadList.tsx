import { displayThreadTitle } from "../../../ui-core/src/threads";
import { useComputed, useSignal } from "@preact/signals";
import { Fragment, type ComponentChildren, type RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRef } from "preact/hooks";
import { listedMember } from "../../../data/src/store-index";
import { childPageKey, PAGE_LIMIT, sameRow, type Handle, type ListSource, type ShellboyData } from "../../../data/src/store";
import type { ThreadSummary } from "../../../data/src/protocol";
import type { SidebarOccurrence } from "../../../ui-core/src/sidebar";
import type { AppModel, Lang, ThreadPresentation } from "../../../ui-core/src";
import type { Translate } from "../../../ui-core/src/i18n";
import type { ScreenData } from "../../../ui-core/src/owner-connection";
import { readFailed } from "../../../ui-core/src/accepted-page";
import { AppSidebarBand, AppSidebarListStatus, AppSidebarOccurrence, sidebarLinkId } from "./AppFrame";
import { ThreadItemContinuation, ThreadItemGroupStatus, ThreadItemLoadingAnnouncement, ThreadItemLoadingRows } from "../system/components/ThreadItem";
import { SidebarSelectionCheckbox, type SidebarThreadSelectionState } from "../system/components/SidebarThreadSelection";
import { sidebarAge, useClockPane } from "./clock-display";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { HELD, running, type ControlState } from "../system/connection-status";
import { CONNECTION_STATUS_ID } from "./AppConnection";
import type { CountFact } from "../system/components/StableValue";
import type { MenuEntry } from "../system/components/Menu";
import { SidebarTree } from "./SidebarTree";

const sidebarItem = (link: Element | null | undefined) => link?.closest<HTMLElement>('[role="treeitem"]');

type RenderRow = (node: SidebarOccurrence, presentation: ThreadPresentation, group: ComponentChildren, firstLoading: boolean, blockedBy: string | undefined) => ComponentChildren;
/** `heldBy`: for a child page that admits nothing (Studio issue 654), the id of the mark that says why; its rows and More stay, blocked. */
type TreeBinding = { scope: Pick<ShellboyData, "listedRow">; instance?: string | null; requestPage(query: SidebarOccurrence["query"], action: "more" | "retry" | "retry-read"): Promise<readonly string[] | undefined>;
  heldBy?(page: string): string | undefined };
type NodeLabels = { loaded?: string; loading: string; more: string; failure: string; moreFailure: string; offline: string };
type SidebarNodeProps = TreeBinding & { present: (row: ThreadSummary) => ThreadPresentation; node: SidebarOccurrence; renderRow: RenderRow; labels: NodeLabels; t: Translate;
  /** The row's own cut admits nothing; the id of the mark that says why. */
  blockedBy?: string };

export function SidebarOccurrenceNode({ present, scope, instance, requestPage, heldBy, node, renderRow, labels, t, blockedBy }: SidebarNodeProps) {
  const { parent, archiveMode } = node.query;
  const childrenBy = heldBy?.(childPageKey(parent, archiveMode));
  const continuationFailed = readFailed(node.page?.continuationError);
  const readFailedHere = node.readRetryPosition !== undefined;
  // A held page that has not reached its end keeps its More, blocked by the mark; a refused read shows its own Retry (Studio issue 654).
  const heldMore = !!childrenBy && !readFailedHere && node.expanded && !!node.page?.partial;
  const footer = node.footer || heldMore;
  const footerPosition = node.footerPosition ?? { posinset: node.children.length + 1, setsize: -1 };
  const opener = useRef<HTMLButtonElement>(null);
  const [focused, setFocused] = useState(false);
  type Handoff = { kind: "idle" } | { kind: "pending"; token: object } | { kind: "accepted"; target?: string };
  const claim = useSignal<Handoff>({ kind: "idle" });
  const handoff = claim.value;
  const revoke = () => { if (claim.peek().kind !== "idle") claim.value = { kind: "idle" }; };
  useLayoutEffect(() => revoke, [scope, instance, parent, archiveMode, node.expanded]);
  useLayoutEffect(() => {
    if (handoff.kind !== "accepted" || claim.peek() !== handoff) return;
    if (document.activeElement === opener.current || (focused && (document.activeElement === document.body || !document.activeElement?.isConnected))) {
      const child = node.children.find(child => child.member.thread_id === handoff.target);
      if (child) sidebarItem(document.getElementById(sidebarLinkId(child.occurrence)))?.focus();
      else if (!opener.current?.isConnected) sidebarItem(document.getElementById(sidebarLinkId(node.occurrence)))?.focus();
    }
    setFocused(false);
    revoke();
  }, [handoff, node.children, focused]);
  useLayoutEffect(() => {
    const button = opener.current;
    if (!footer && handoff.kind === "idle" && focused && button && document.activeElement === button) {
      sidebarItem(button.closest('[role="group"]'))?.focus();
    }
  }, [footer, handoff.kind, focused]);
  const row = useListedRow(scope, node.source, node.member.thread_id);
  const presentation = row && present(row);
  const action = node.page?.action;
  const disabled = heldMore || action === "offline" || node.busy || !footer || handoff.kind !== "idle";
  const firstLoading = node.expanded && !!node.page?.firstLoading && !readFailedHere && action !== "offline";
  const placeholderRows = firstLoading && node.totals?.count !== undefined ? Math.min(node.totals.count, PAGE_LIMIT) : 0;
  const continuationState = heldMore ? { kind: "unavailable" as const, by: childrenBy } : action === "offline" ? { kind: "unavailable", by: CONNECTION_STATUS_ID } as const
    : node.busy || handoff.kind === "pending" ? running(labels.loading) : disabled ? HELD : undefined;
  const hadPending = useRef(false);
  const [announcement, announce] = useState("");
  useEffect(() => {
    if (!node.expanded || firstLoading) announce("");
    else if (hadPending.current && node.page?.loaded && !node.page.error) announce(labels.loaded ?? "");
    hadPending.current = node.expanded && firstLoading;
  }, [node.expanded, firstLoading, node.page?.loaded, node.page?.error, labels.loaded]);
  const continuePage = () => {
    if (disabled || claim.peek().kind !== "idle") return;
    const token = document.activeElement === opener.current ? {} : undefined;
    if (token) claim.value = { kind: "pending", token };
    void requestPage(node.query, continuationFailed ? "retry" : "more").then(accepted => {
      const current = claim.peek();
      if (current.kind === "pending" && current.token === token) claim.value = { kind: "accepted", target: accepted?.[0] };
    });
  };
  const failureId = `thread-tree-failure-${encodeURIComponent(node.occurrence)}`;
  const group = node.expanded ? <div role="group" aria-label={displayThreadTitle(t, presentation?.summary)} aria-busy={node.busy || undefined}>
    {node.readRetryPosition && <Notice lane="tree" tone="bad" treeAction actions={<Button variant="retry" role="treeitem"
      aria-describedby={`${failureId}-read`} aria-level={node.depth + 2} aria-setsize={node.readRetryPosition.setsize} aria-posinset={node.readRetryPosition.posinset} tabIndex={-1}
      state={node.page?.readRetryBlocked ? { kind: "unavailable", by: CONNECTION_STATUS_ID } : node.page?.readRetryBusy ? running(labels.loading) : undefined}
      onClick={() => void requestPage(node.query, "retry-read")}>{t("action.retry")}</Button>}><span id={`${failureId}-read`}>{labels.failure}</span></Notice>}
    {node.children.map(child => <SidebarOccurrenceNode key={child.occurrence} present={present} scope={scope} instance={instance} requestPage={requestPage} heldBy={heldBy}
      node={child} renderRow={renderRow} labels={labels} t={t} blockedBy={childrenBy} />)}
    {placeholderRows ? <ThreadItemLoadingRows rows={placeholderRows} /> : null}
    {/* A page held by its owner's mark adds no words of its own: the mark says why (Studio issue 654). */}
    {action === "offline" && !readFailedHere && !footer && !childrenBy ? <ThreadItemGroupStatus>{labels.offline}</ThreadItemGroupStatus> : null}
    {footer || handoff.kind !== "idle" || focused ? <Notice key="continuation" lane="tree" treeAction tone={continuationFailed ? "bad" : undefined}
      actions={<ThreadItemContinuation key="control" retry={continuationFailed} t={t} id={`thread-tree-more-${encodeURIComponent(node.occurrence)}`}
        aria-describedby={continuationFailed ? failureId : undefined} buttonRef={opener} aria-level={node.depth + 2} aria-setsize={footerPosition.setsize}
        aria-posinset={footerPosition.posinset} tabIndex={-1} state={continuationState}
        onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); revoke(); }} onClick={continuePage}>{labels.more}</ThreadItemContinuation>}>
      <span id={failureId}>{labels.moreFailure}</span>
    </Notice> : null}
  </div> : null;
  // The member left its list in this same update; the surface drops the node on its next render.
  if (!presentation) return null;
  return renderRow(node, presentation, <>{group}<ThreadItemLoadingAnnouncement message={announcement} /></>, firstLoading, blockedBy);
}

/** A row node reads its own row by key: content-only commits re-render this node alone (Studio issue 593). */
function useListedRow(scope: Pick<ShellboyData, "listedRow">, source: ListSource, id: string): ThreadSummary | undefined {
  const last = useRef<ThreadSummary>();
  return useComputed(() => {
    const next = scope.listedRow(source, id);
    return last.current = next && last.current && sameRow(last.current, next) ? last.current : next;
  }).value;
}

type ChildQuery = SidebarOccurrence["query"];
/** The child pages and scoped totals the shown tree asks for, held while it asks and closed with the owner (Studio issue 587). */
export function useChildReads(data: ScreenData | undefined, demand: ReadonlyMap<string, ChildQuery>, totalDemand: ReadonlyMap<string, ChildQuery>) {
  const handles = useRef<{ owner?: ScreenData; handles: Map<string, Handle> }>({ handles: new Map() });
  useLayoutEffect(() => {
    const current = handles.current;
    if (current.owner !== data) {
      for (const handle of current.handles.values()) handle.close();
      current.handles.clear();
      current.owner = data;
    }
    const owner = current.owner;
    if (!owner) return;
    for (const [key, query] of demand) {
      if (!current.handles.has(key)) current.handles.set(key, owner.trackParentChildren(owner.threadContext(query.parent), query.archiveMode));
    }
    for (const [key, query] of totalDemand) {
      if (!current.handles.has(`total:${key}`)) current.handles.set(`total:${key}`, owner.trackChildTotals(owner.threadContext(query.parent), query.archiveMode));
    }
    for (const [key, handle] of current.handles) {
      if (key.startsWith("total:") ? totalDemand.has(key.slice(6)) : demand.has(key)) continue;
      handle.close();
      current.handles.delete(key);
    }
  }, [data, demand, totalDemand]);
  useLayoutEffect(() => () => { for (const handle of handles.current.handles.values()) handle.close(); handles.current.handles.clear(); }, [data]);
}

export type OwnerListAction = { intent: "more" | "retry" | "refresh"; busy?: boolean; blocked?: ControlState; run(): void };
type FlatRow = { occurrence: SidebarOccurrence; accepted: ThreadSummary };
/** One band of an owner's list: Pinned, All or Archive with its heading, or the rows of one owner under a heading drawn by its parent. */
export type OwnerListBand = { key: "pins" | "all" | "archive"; count?: CountFact; partial?: boolean; loading: boolean; open: boolean; fold(add: boolean): void;
  roots: readonly SidebarOccurrence[]; actions: readonly OwnerListAction[] } | { key: "rows"; /** The tree's accessible name: its owner. */ name: string; rows: readonly FlatRow[]; actions: readonly OwnerListAction[] };

/**
 * One owner's Thread list as data (Studio issue 654). Each owner's adapter returns it from that owner's accepted facts;
 * OwnerThreadList alone draws it. Optional capabilities (menu, selection, child pages) take their control away when absent.
 */
export type OwnerListValue = {
  t: Translate; lang: Lang; bands: readonly OwnerListBand[];
  present(row: ThreadSummary): ThreadPresentation;
  selected?: string; leading?: string; clock?: AppModel["coarseNow"];
  status: { loading: boolean; empty: boolean; filtered: boolean; note?: "sign-in" | "bounded" | "unavailable"; pinError?: { retry(): void; state?: ControlState } };
  navigation: { kind: "route"; after(): void } | { kind: "command"; open(id: string): void };
  /** The top-level rows' cut admits nothing: they stay where they are and open nothing; the id of the owner's state mark that says why. */
  blockedBy?: string;
  menu?: (row: ThreadSummary, occurrence: string, unread: boolean) => MenuEntry[];
  selection?: SidebarThreadSelectionState;
  unread?(row: ThreadSummary): boolean;
  tree?: TreeBinding & { fold(occurrence: string, open: boolean): void };
  focus?: { pane(node: HTMLDivElement | null): void; remember(id: string): void; last: MutableRef<string | undefined>; list: RefObject<HTMLDivElement> };
};

/** Accepted summaries drawn as top-level rows without children (Needs you). */
export function flatOwnerRows(owner: string, rows: readonly ThreadSummary[]): FlatRow[] {
  return rows.map((row, index) => ({ accepted: row, occurrence: {
    occurrence: JSON.stringify([owner, row.thread_id]), member: listedMember(row), source: "main",
    query: { parent: row.thread_id, archiveMode: "exclude" }, children: [], depth: 0,
    childAvailable: false, expanded: false, busy: false, footer: false,
    position: { setsize: rows.length, posinset: index + 1 }, awaiting: { count: 0, exact: false }, urgency: undefined,
  } }));
}

export function OwnerThreadList({ value }: { value: OwnerListValue }) {
  const { t, lang, navigation, focus, tree, status } = value;
  const pane = useClockPane();
  const paneRef = useCallback((node: HTMLDivElement | null) => { pane.ref(node); focus?.pane(node); }, [pane.ref, focus?.pane]);
  const labels = { loaded: t("sidebar.childrenLoaded"), loading: t("common.loadingRows"), more: t("threads.more"), failure: t("sidebar.childReadFailed"), moreFailure: t("section.moreFailed"), offline: t("sidebar.childRetryOffline") };
  const renderRow: RenderRow = (node, presentation, group, firstLoading, blockedBy) => {
    const live = presentation.summary, id = live.thread_id, unread = value.unread?.(live) ?? false;
    return <AppSidebarOccurrence key={node.occurrence} node={node} presentation={presentation} firstLoading={firstLoading} selected={value.selected} t={t} lang={lang}
      unread={unread} shellLeading={node.occurrence === value.leading} group={group} age={sidebarAge(pane.visible ? value.clock : undefined, live.updated_at)}
      beforeLink={value.selection?.selecting ? <SidebarSelectionCheckbox selection={value.selection} id={id} title={displayThreadTitle(value.t, live) ?? id} archived={live.archived_at !== undefined} /> : undefined}
      onFold={open => tree?.fold(node.occurrence, open)} blockedBy={blockedBy}
      command={navigation.kind === "command" ? navigation.open : undefined}
      onSelect={navigation.kind === "route" ? navigation.after : undefined}
      menu={value.menu && { label: t("thread.rowMenu"), entries: value.menu(live, node.occurrence, unread) }} />;
  };
  return <div class="side-list" ref={paneRef} onFocusIn={!focus ? undefined : event => {
    const target = event.target as HTMLElement;
    const link = target.closest<HTMLAnchorElement>('a[id^="thread-link-sidebar-"]') ?? (target.tagName === "BUTTON" && target.getAttribute("role") === "treeitem" ? null : sidebarItem(target))?.querySelector<HTMLAnchorElement>('a[id^="thread-link-sidebar-"]');
    if (!link) return;
    focus.remember(link.id);
    focus.last.current = link.id;
  }} onFocusOut={!focus ? undefined : event => {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !focus.list.current?.contains(next)) focus.last.current = undefined;
  }}>
    {status.pinError ? <div class="side-search"><Notice tone="bad" actions={<Button variant="retry" state={status.pinError.state} onClick={status.pinError.retry}>{t("action.retry")}</Button>}>
      {t("section.namedFailure", { subject: t("sidebar.readPinned") })}</Notice></div> : null}
    {/* The reason comes before the band's own way back (Needs you's Refresh under sign-in). */}
    {status.note ? <div class="side-note" role="status">{t(status.note === "sign-in" ? "owners.signIn" : status.note === "bounded" ? "owners.bounded" : "owners.unavailable")}</div> : null}
    {value.bands.length ? <div class="tree">{value.bands.map(band => {
      const actions = band.actions.length ? <div class="side-note">{band.actions.map((action, place) => continuation(place, action.intent,
        action.busy ? running(t("common.loadingRows")) : action.blocked, action.run, t))}</div> : null;
      // The rows and their continuation stand in the list's own column, spaced like every band's.
      if (band.key === "rows") return <Fragment key={band.key}>
        {band.rows.length ? <SidebarTree name={band.name}>{band.rows.map(row => renderRow(row.occurrence, value.present(row.accepted), null, false, value.blockedBy))}</SidebarTree> : null}
        {actions}</Fragment>;
      return <AppSidebarBand key={band.key}
        label={t(band.key === "pins" ? "sidebar.pinned" : band.key === "archive" ? "sidebar.archive" : "sidebar.all")}
        count={band.count} partial={band.partial} loading={band.loading} lang={lang} t={t} open={band.open} onFold={band.fold}
        rows={band.roots.length && tree ? band.roots.map(node => <SidebarOccurrenceNode key={node.occurrence} {...tree} node={node} present={value.present} renderRow={renderRow} labels={labels} t={t} blockedBy={value.blockedBy} />) : undefined}
        continuation={actions} />;
    })}</div> : null}
    <AppSidebarListStatus t={t} loading={status.loading} empty={status.empty} filtered={status.filtered} />
  </div>;
}

/** The sidebar list's next read: each action is one decision of its form and its label (Studio issue 624). */
// Keyed by its place: More becoming Retry, or back, is the same node and keeps the person's focus (Studio issue 654).
function continuation(place: number, action: OwnerListAction["intent"], state: ControlState | undefined, run: () => void, t: Translate) {
  switch (action) {
    case "more": return <Button key={place} variant="list-action" state={state} onClick={run}>{t("threads.more")}</Button>;
    case "retry": return <Button key={place} variant="retry" state={state} onClick={run}>{t("action.retry")}</Button>;
    case "refresh": return <Button key={place} variant="ghost" state={state} onClick={run}>{t("common.refresh")}</Button>;
  }
}

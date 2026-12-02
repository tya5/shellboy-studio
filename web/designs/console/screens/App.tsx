import { Fragment, type ComponentChildren } from "preact";
import { useWorkSheetDialog } from "../system/components/WorkSheet";
import { clockAge, useClockPane } from "./clock-display";
import { SetupWarning, StartupTroubleshooting } from "./StartupTroubleshooting";
import { CoreBanner, CoreStatusLink } from "./CoreSettings";
import { SidebarTree, siblingPositions } from "./SidebarTree";
import threadListLimits from "../../../data/src/core-thread-list-limits.json";
import type { ThreadSummary } from "../../../data/src/protocol";
import type { ListFilter, ParentChildrenHandle } from "../../../data/src/store";
import { DEFAULT_CLOSED_SIDEBAR_BANDS } from "../../../ui-core/src/prefs";
import { childQueryIdentity, sidebarGroups, type SidebarRow } from "../../../ui-core/src/sidebar";
import { BrandLogo } from "../system/components/BrandLogo";
import { threadMenuEntries } from "../system/components/thread-menu";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CAPABILITY_TAGS, CAPABILITY_CWDS, CAPABILITY_REPARENT, formatRoute, readSidebarWidth, SIDEBAR_WIDTH_MAX, SIDEBAR_WIDTH_MIN, statusLabel, viewShortcut, navShortcut, panelShortcut, type DesignContext, type ViewName } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { Tooltip } from "../system/components/Tooltip";
import { Field } from "../system/components/Field";
import { FilterChips } from "../system/components/FilterChips";
import { FilterMenu } from "../system/components/FilterMenu";
import { Icon, type IconRole } from "../system/components/Icon";
import { LoadingCount, LoadingRows } from "../system/components/LoadingRows";
import { MoreMenu } from "../system/components/MoreMenu";
import { NavItem } from "../system/components/NavItem";
import { Notice } from "../system/components/Notice";
import { StatusMark } from "../system/components/StatusMark";
import { ThreadDeleteDialog, type ThreadDeleteTarget } from "../system/components/ThreadDeleteDialog";
import { ThreadGroup } from "../system/components/ThreadGroup";
import { ThreadItem } from "../system/components/ThreadItem";
import { ThreadTagEditor } from "../system/components/ThreadTagEditor";
import { ThreadMovePicker } from "../system/components/ThreadMovePicker";
import { ShellFooter, ShellToggle } from "../system/components/ShellToggle";
import { useSidebarThreadSelection } from "../system/components/SidebarThreadSelection";
import { formatCount, formatNumber } from "../../../ui-core/src";
import { ThreadHeader } from "./ThreadHeader";
import { Conversation } from "./Conversation";
import { Inbox } from "./Inbox";
import { Analytics } from "./Analytics";
import { AppsHost } from "./Apps";
import { Branches } from "./Branches";
import { Settings } from "./Settings";
import { Setup } from "./Setup";
import { SettingsView } from "./SettingsView";
import { AuthPrompt } from "./AuthPrompt";
import { LayoutSeparator } from "../system/components/LayoutSeparator";
import { layoutWidthStyle } from "../system/layout";

const SEARCH_DEBOUNCE_MS = 200;
// Every sidebar scope reserves one tag filter for the Pinned band.
const MAX_SELECTED_TAGS = threadListLimits.maxTags - 1;
const sidebarLinkId = (key: string) => `thread-link-sidebar-${encodeURIComponent(key)}`;
type SidebarEntry<F> = { kind: "row"; index: number } | { kind: "footer"; footer: F } | { kind: "branch-start"; occurrence: string } | { kind: "branch-end"; occurrence: string };
function nestSidebarEntries<F>(entries: readonly SidebarEntry<F>[], render: (entry: Exclude<SidebarEntry<F>, { kind: "branch-start" | "branch-end" }>, index: number) => ComponentChildren,
  branch: (occurrence: string) => { label: string; busy: boolean }) {
  const root: ComponentChildren[] = [];
  const stack: Array<{ children: ComponentChildren[]; occurrence?: string }> = [{ children: root }];
  entries.forEach((entry, index) => {
    if (entry.kind === "branch-start") { stack.push({ children: [], occurrence: entry.occurrence }); return; }
    if (entry.kind === "branch-end") {
      const current = stack.pop();
      if (!current?.occurrence) return;
      const state = branch(current.occurrence);
      stack.at(-1)?.children.push(<div key={`branch:${current.occurrence}`} role="group" aria-label={state.label} aria-busy={state.busy || undefined}>{current.children}</div>);
      return;
    }
    stack.at(-1)?.children.push(render(entry, index));
  });
  return root;
}

export function App({ context }: { context: DesignContext }) {
  const model = context.model;
  const appRef = useRef<HTMLDivElement>(null);
  const panelVisible = () => (appRef.current?.clientWidth ?? 0) >= 1180;
  const sidebarPane = useClockPane();
  const [phonePanel, setPhonePanel] = useState<string>();
  const activityThread = model.coreActivityThread.value;
  const openThread = model.handle.value?.threadId;
  useEffect(() => {
    if (!activityThread || activityThread !== openThread) return;
    model.coreActivityThread.value = undefined;
    model.setPanelTab("work");
    if (matchMedia("(max-width: 899px)").matches) setPhonePanel(activityThread);
  }, [activityThread, model, openThread]);
  const togglePanelSheet = () => {
    const thread = model.handle.peek()?.threadId;
    if (thread) setPhonePanel(current => current === thread ? undefined : thread);
  };
  useLayoutEffect(() => model.bindPanelPreference({
    visible: panelVisible,
    collapsed: () => context.prefs.peek().panelCollapsed === true,
    write: panelCollapsed => context.setPrefs({ panelCollapsed }),
  }), [model, context]);
  const threadSelection = useSidebarThreadSelection(model, () => document.getElementById("sidebar-thread-list-heading"));
  const [deleteThread, setDeleteThread] = useState<ThreadDeleteTarget & { rowKey: string }>();
  const [tagEditorId, setTagEditorId] = useState<string>();
  const sidebarListRef = useRef<HTMLDivElement>(null);
  const setSidebarPane = useCallback((node: HTMLDivElement | null) => {
    sidebarListRef.current = node;
    sidebarPane.ref(node);
  }, [sidebarPane.ref]);
  const lastSidebarFocus = useRef<string>();
  // Where the last focused link is, so focus can land on whatever takes its place. One entry.
  const sidebarPosition = useRef<{ id: string; index: number }>();

  const sidebarLinks = () => [...(sidebarListRef.current?.querySelectorAll<HTMLAnchorElement>('a[id^="thread-link-sidebar-"]') ?? [])];
  const rememberSidebarPosition = (id: string, links = sidebarLinks()) => {
    const index = links.findIndex(link => link.id === id);
    if (index >= 0) sidebarPosition.current = { id, index };
  };
  const resolveSidebarLink = (linkId: string, threadId?: string) => {
    const links = sidebarLinks();
    const href = threadId === undefined ? undefined : formatRoute({ view: "conversation", threadId });
    const direct = links.find(link => link.id === linkId) ?? (href && links.find(link => link.getAttribute("href") === href));
    if (direct) return direct;
    const position = sidebarPosition.current?.id === linkId ? sidebarPosition.current.index : undefined;
    return (position !== undefined ? links[position] ?? links[Math.min(position - 1, links.length - 1)] : undefined)
      ?? document.getElementById("sidebar-thread-list-heading");
  };
  const t = model.t.value;
  const route = model.route.value;
  useEffect(() => { model.actionError.value = undefined; }, [model, route]);
  const [drawer, setDrawer] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [responsiveReady, setResponsiveReady] = useState(false);
  const drawerOpener = useRef<HTMLButtonElement>(null);
  const drawerClose = useRef<HTMLButtonElement>(null);
  const closeDrawer = () => setDrawer(false);
  useLayoutEffect(() => {
    const app = appRef.current;
    const shell = shellRef.current;
    if (!app || !shell) return;
    const fit = () => {
      const narrow = getComputedStyle(shell).getPropertyValue("--thread-sidebar-mode").trim() === "drawer";
      setNarrow(narrow);
      setResponsiveReady(true);
      if (!narrow) setDrawer(false);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(app);
    return () => observer.disconnect();
  }, []);
  const dialog = useWorkSheetDialog({ open: narrow === true && drawer, onClose: closeDrawer,
    getReturnFocusTarget: () => drawerOpener.current,
    focusOnOpen: () => drawerClose.current?.focus() });
  const Sidebar = narrow ? "dialog" : "aside";
  const sidebarClock = sidebarPane.visible ? model.coarseNow : undefined;
  const [settings, setSettings] = useState(false);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<ListFilter>({});
  const picker = model.modelPicker.value;
  useEffect(() => { if (picker.open && picker.thread !== model.selectedId.value) model.closeModelPicker(); }, [picker.open, picker.thread, model.selectedId.value]);



  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229
        || document.querySelector('dialog:modal, dialog[open][aria-modal="true"], [role="dialog"][aria-modal="true"]:not([hidden])')) return;
      const target = e.target instanceof Element ? e.target : document.activeElement;
      if (target?.closest('input,textarea,select,[role="textbox"]')
        || (target instanceof HTMLElement && target.isContentEditable)) return;
      if (navShortcut(e) && (document.querySelector(".app")?.clientWidth ?? 0) >= 900) {
        e.preventDefault();
        context.setPrefs({ navCollapsed: !context.prefs.value.navCollapsed });
        return;
      }
      if (panelShortcut(e) && model.route.peek().view === "conversation" && model.handle.peek()) {
        e.preventDefault();
        if (!panelVisible() || phonePanel === model.handle.peek()?.threadId) togglePanelSheet();
        else model.togglePanel();
        return;
      }
      const view = viewShortcut(e);
      if (view) {
        e.preventDefault();
        model.showView(view);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [model, context, phonePanel]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const next: ListFilter = { ...filters, ...(query.trim() ? { query: query.trim() } : {}) };
      const current = model.data.listFilter.peek();
      if (current.query !== next.query || current.archived !== next.archived || current.awaiting !== next.awaiting || current.cwd !== next.cwd
        || JSON.stringify(current.tags) !== JSON.stringify(next.tags)) model.data.setListFilter(next);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [model, query, filters, route.view]);

  const nav = (view: ViewName, role: IconRole, label: string, count?: number | `${number}+`) => <NavItem key={view} href={formatRoute({ view })} role={role} label={label} current={route.view === view} {...(count !== undefined ? { count } : {})} />;
  const conversationNav = nav("conversation", "nav.conversation", t("view.conversation"));
  const inboxNav = nav("inbox", "nav.inbox", t("view.inbox"), formatCount(model.pendingCount.value));
  const moreItems = ([["apps", "nav.apps"], ["branches", "nav.branches"], ["analytics", "nav.analytics"], ["settings", "nav.settings"]] as const).map(([view, role]) => ({ key: view, href: formatRoute({ view }), role, label: t(`view.${view}`), current: route.view === view }));

  const list = model.data.threadList.value;
  const sidebarSelected = route.view === "conversation" ? model.selectedId.value : undefined;
  const appliedFilter = list.filter;
  const flat = !!(appliedFilter?.query || appliedFilter?.cwd || appliedFilter?.tags?.length
    || appliedFilter?.awaiting || (appliedFilter?.archived && appliedFilter.archived !== "exclude"));
  const pinned = model.data.pinnedThreads.value;
  const pinnedIds = model.data.pinnedThreadIds.value;
  const archive = model.data.archivedList.value;
  const archived = archive.items;
  const scopedPages = useMemo(() => {
    const result = { pins: new Map<string, ThreadSummary[]>(), all: new Map<string, ThreadSummary[]>(), archive: new Map<string, ThreadSummary[]>() };
    for (const band of ["pins", "all", "archive"] as const) for (const [pageKey, page] of model.data.childLists.value) {
      const parsed = JSON.parse(pageKey) as ["pins" | "all" | "archive", "only" | "exclude", string];
      if (parsed[0] === band) result[band].set(childQueryIdentity(parsed[2], parsed[1]), [...page.rows]);
    }
    return result;
  }, [model.data.childLists.value]);
  const sidebarRows = pinned;
  const groups = useMemo(() => sidebarGroups(sidebarRows, pinnedIds, sidebarSelected, flat, list.items, archived, archive.nextCursor !== undefined, scopedPages),
    [sidebarRows, pinnedIds, sidebarSelected, flat, list.items, archived, archive.nextCursor, scopedPages]);
  const lowerBound = { pins: false, all: list.nextCursor !== undefined, archive: archive.nextCursor !== undefined };
  const revealGroups = JSON.stringify(groups.filter(group => group.rows.some(row => row.summary.thread_id === sidebarSelected)).map(group => group.key));
  const revealParents = JSON.stringify(groups.flatMap(group => group.rows.filter(row => row.reveal).map(row => row.key)));
  const sidebarVisible = !responsiveReady ? false : narrow ? drawer : !context.prefs.value.navCollapsed;
  const closedBands = context.prefs.value.sidebarClosedBands ?? DEFAULT_CLOSED_SIDEBAR_BANDS;
  const openParents = context.prefs.value.sidebarOpenParents ?? [];
  type ChildQuery = { owner: typeof model.data; parent: string; archiveMode: "only" | "exclude" };
  type ChildFooter = { occurrence: string; query: ChildQuery; pageKey: string };
  const sidebarProjection = useMemo(() => {
    const branches = new Map<string, { entries: Array<SidebarEntry<ChildFooter>> }>();
    const demand = new Map<string, { bands: Set<"pins" | "all" | "archive">; query: ChildQuery }>();
    for (const group of groups) {
      const visible = new Set<number>();
      branches.set(group.key, { entries: [] });
      if (!sidebarVisible || closedBands.includes(group.key)) continue;
      let hiddenAt: number | undefined;
      for (let index = 0; index < group.rows.length; index++) {
        const row = group.rows[index]!;
        if (hiddenAt !== undefined && row.depth <= hiddenAt) hiddenAt = undefined;
        if (hiddenAt !== undefined) continue;
        visible.add(index);
        if (!(openParents.includes(row.key) && row.summary.has_children) && row.summary.has_children) hiddenAt = row.depth;
        if (openParents.includes(row.key) && row.summary.has_children) {
          const archiveMode = row.summary.archived_at || group.key === "archive" ? "only" as const : "exclude" as const;
          const queryKey = childQueryIdentity(row.summary.thread_id, archiveMode);
          const query = { owner: model.data, parent: row.summary.thread_id, archiveMode };
          const demandRow = demand.get(queryKey) ?? { bands: new Set<"pins" | "all" | "archive">(), query };
          demandRow.bands.add(group.key);
          demand.set(queryKey, demandRow);
        }
      }
      const at = new Map<number, ChildFooter[]>();
      for (const index of visible) {
        const row = group.rows[index]!;
        if (!openParents.includes(row.key) || !row.summary.has_children) continue;
        let last = index;
        for (const candidate of visible) {
          if (candidate <= index) continue;
          if (group.rows[candidate]!.depth <= row.depth) break;
          last = candidate;
        }
        const archiveMode = row.summary.archived_at || group.key === "archive" ? "only" as const : "exclude" as const;
        const query = { owner: model.data, parent: row.summary.thread_id, archiveMode };
        const pageKey = model.data.childPageKey(group.key, query.parent, query.archiveMode);
        const state = model.data.childLists.value.get(pageKey);
        if (state?.loaded && state.nextCursor === undefined && !state.error) continue;
        const footers = at.get(last) ?? [];
        footers.push({ occurrence: row.key, query, pageKey });
        at.set(last, footers);
      }
      const entries = branches.get(group.key)!.entries;
      const closesAt = new Map<number, string[]>();
      for (const index of visible) {
        const row = group.rows[index]!;
        if (openParents.includes(row.key) && row.summary.has_children) {
          let last = index;
          for (const candidate of visible) {
            if (candidate <= index) continue;
            if (group.rows[candidate]!.depth <= row.depth) break;
            last = candidate;
          }
          const closing = closesAt.get(last) ?? [];
          closing.push(row.key);
          closesAt.set(last, closing);
          entries.push({ kind: "branch-start", occurrence: row.key });
        }
        entries.push({ kind: "row", index });
        for (const footer of (at.get(index) ?? []).sort((a, b) => JSON.parse(b.occurrence).length - JSON.parse(a.occurrence).length)) entries.push({ kind: "footer", footer });
        for (const occurrence of (closesAt.get(index) ?? []).sort((a, b) => JSON.parse(b).length - JSON.parse(a).length)) entries.push({ kind: "branch-end", occurrence });
      }
    }
    return { branches, demand };
  }, [groups, closedBands, openParents, model, model.data.childLists.value, sidebarVisible]);
  const childDemand = sidebarProjection.demand;
  const childHandles = useRef<{ owner: typeof model.data; handles: Map<string, ParentChildrenHandle> }>({ owner: model.data, handles: new Map() });
  const focusAfterMore = useRef<{ token: number; actionOccurrence: string; band: "pins" | "all" | "archive"; focused: boolean }>();
  const continuationToken = useRef(0);
  const focusedContinuation = useRef<string>();
  const [continuationResult, setContinuationResult] = useState<{ token: number; occurrence: string; band: "pins" | "all" | "archive"; rows: readonly string[] }>();
  useLayoutEffect(() => {
    const current = childHandles.current;
    if (current.owner !== model.data) {
      for (const handle of current.handles.values()) handle.close();
      current.handles.clear();
      current.owner = model.data;
      focusAfterMore.current = undefined;
      setContinuationResult(undefined);
    }
    for (const [key, demand] of childDemand) {
      const handle = current.handles.get(key);
      if (handle) handle.setBands([...demand.bands]);
      else current.handles.set(key, model.data.trackParentChildren([...demand.bands], demand.query.parent, demand.query.archiveMode));
    }
    for (const [key, handle] of current.handles) if (!childDemand.has(key)) { handle.close(); current.handles.delete(key); }
  }, [model, childDemand]);
  useEffect(() => () => { for (const handle of childHandles.current.handles.values()) handle.close(); childHandles.current.handles.clear(); }, [model]);
  useLayoutEffect(() => {
    const pending = focusAfterMore.current;
    const result = continuationResult;
    if (!pending?.focused || !result?.rows.length || result.occurrence !== pending.actionOccurrence || result.band !== pending.band || result.token !== pending.token) return;
    const group = groups.find(item => item.key === pending.band);
    const branchVisible = sidebarVisible && !closedBands.includes(pending.band) && openParents.includes(pending.actionOccurrence)
      && sidebarProjection.branches.get(pending.band)?.entries.some(entry => entry.kind === "branch-start" && entry.occurrence === pending.actionOccurrence);
    if (!branchVisible) { focusAfterMore.current = undefined; setContinuationResult(undefined); return; }
    const occurrence = group?.rows.find(item => item.key === pending.actionOccurrence);
    if (!occurrence) { focusAfterMore.current = undefined; return; }
    const row = group?.rows.find(item => item.summary.thread_id === result.rows[0]
      && item.summary.parent_thread_id === occurrence.summary.thread_id
      && JSON.stringify(JSON.parse(item.key).slice(0, -1)) === JSON.stringify(JSON.parse(occurrence.key)));
    focusAfterMore.current = undefined;
    if (row) document.getElementById(sidebarLinkId(row.key))?.focus();
    setContinuationResult(undefined);
  }, [groups, continuationResult, sidebarProjection, sidebarVisible, closedBands, openParents]);
  // Selection writes the same preferences as explicit disclosure; subsequent user folds win.
  useLayoutEffect(() => {
    const selectedGroups = JSON.parse(revealGroups) as string[];
    if (!selectedGroups.length) return;
    const prefs = context.prefs.peek();
    const closed = prefs.sidebarClosedBands ?? DEFAULT_CLOSED_SIDEBAR_BANDS;
    const parents = prefs.sidebarOpenParents ?? [];
    const selectedParents = JSON.parse(revealParents) as string[];
    const nextOpen = [...new Set([...parents, ...selectedParents])].slice(-1000);
    const nextClosed = closed.filter(key => !selectedGroups.includes(key));
    if (nextClosed.length !== closed.length || nextOpen.length !== parents.length || nextOpen.some((id, i) => parents[i] !== id)) {
      context.setPrefs({ sidebarClosedBands: nextClosed, sidebarOpenParents: nextOpen });
    }
  }, [context, sidebarSelected, revealGroups, revealParents]);
  // The links change only with the rows and the folds; a render for anything else scans nothing.
  useLayoutEffect(() => {
    const links = sidebarLinks();
    if (sidebarPosition.current) rememberSidebarPosition(sidebarPosition.current.id, links);
    const claimed = lastSidebarFocus.current;
    if (!claimed || links.some(link => link.id === claimed)) return;
    lastSidebarFocus.current = undefined;
    resolveSidebarLink(claimed)?.focus();
  }, [groups, closedBands, context.prefs.value.sidebarOpenParents]);
  const setFold = (field: "sidebarClosedBands" | "sidebarOpenParents", id: string, add: boolean) => {
    const keys = (context.prefs.peek()[field] ?? (field === "sidebarClosedBands" ? DEFAULT_CLOSED_SIDEBAR_BANDS : [])).filter(key => key !== id);
    context.setPrefs({ [field]: add ? [...keys, id].slice(-1000) : keys });
  };
  const editThreadTags = (id: string) => {
    model.threadActions.openTagsFor(id);
    setTagEditorId(id);
    setDrawer(false);
  };
  const canTag = model.data.capabilities.value.includes(CAPABILITY_TAGS);
  const canCwd = model.data.capabilities.value.includes(CAPABILITY_CWDS);
  const changeFilters = (change: ListFilter) => setFilters(current => ({ ...current, ...change }));
  const activeFilters = [
    ...(filters.awaiting ? [{ key: "awaiting", icon: "panel.reply_needed" as const, label: t("sidebar.needsYou"), remove: () => changeFilters({ awaiting: undefined }) }] : []),
    ...(filters.cwd ? [{ key: "cwd", label: filters.cwd, remove: () => changeFilters({ cwd: undefined }) }] : []),
    ...(filters.tags ?? []).map(tag => ({ key: `tag:${tag}`, icon: "action.editTags" as const, label: tag, remove: () => changeFilters({ tags: filters.tags?.length === 1 ? undefined : filters.tags?.filter(value => value !== tag) }) })),
  ];
  const selectedTags = filters.tags ?? [];
  const filterEntries = ({ tags, directories, moreTags, moreDirectories }: Parameters<Parameters<typeof FilterMenu>[0]["entries"]>[0]) => [
    { key: "awaiting", icon: "panel.reply_needed" as const, label: t("sidebar.needsYou"), onSelect: () => changeFilters({ awaiting: filters.awaiting ? undefined : "human" }) },
    ...(canCwd ? directories.map(cwd => ({ key: `cwd:${cwd}`, icon: "thread.directory" as const, label: t("sidebar.directory", { name: cwd }), onSelect: () => changeFilters({ cwd }) })) : []),
    ...(canTag ? tags.map(tag => ({
      key: `tag:${tag}`, icon: "action.editTags" as const, label: t("sidebar.tag", { name: tag }),
      disabled: selectedTags.includes(tag) || selectedTags.length >= MAX_SELECTED_TAGS,
      onSelect: () => changeFilters({ tags: [...selectedTags, tag] }),
    })) : []),
    ...(moreTags ? [{ key: "more-tags", icon: "sidebar.moreFilters" as const, label: t("org.moreTags"), keepOpen: true, onSelect: moreTags }] : []),
    ...(moreDirectories ? [{ key: "more-cwds", icon: "sidebar.moreFilters" as const, label: t("org.moreDirs"), keepOpen: true, onSelect: moreDirectories }] : []),
  ];

  const selected = model.selectedId.value;
  const row = model.selectedRow.value;
  const details = model.details.value;
  const conn = model.connection.value;
  const desktop = model.data.desktop.value;
  const desktopDiagnostic = model.data.desktopDiagnostic.value;
  const title = route.view === "conversation" ? (details?.title ?? row?.summary.title) : t(`view.${route.view}`);

  const [deferredExit, setDeferredExit] = useState<"detached" | "not-sent">();
  const [wasConnected, setWasConnected] = useState(false);
  useEffect(() => { if (conn === "connected") setWasConnected(true); }, [conn]);
  const launcher = model.data.launcher.value;
  const connectionState = conn === "connected" ? "connected" : launcher?.phase === "failed" && launcher.failure?.kind === "protocol_mismatch" ? "mismatch"
    : conn === "ownerDown" || conn === "authNeeded" ? "disconnected" : wasConnected ? "reconnecting" : "connecting";
  const statusFooter = <footer class={`status${connectionState === "connected" ? "" : " status-attention"}`}>
    {connectionState === "connected" && desktop && model.data.coreManagement.value ? <CoreStatusLink model={model} /> : <StatusMark feedback
      status={connectionState === "connected" ? "completed" : connectionState === "disconnected" || connectionState === "mismatch" ? "recovery" : "waiting"}
      label={t(`conn.${connectionState}`)} />}
    {connectionState === "connected" ? null : <span>{t(`conn.guidance.${connectionState}`)}</span>}
    {connectionState === "mismatch" ? <a class="nav-link" href="https://github.com/tya5/shellboy-studio/releases">{t("conn.releaseNotes")}</a>
      : connectionState === "disconnected" ? <a class="nav-link" href={formatRoute({ view: "setup" })}>{t("setup.openConnection")}</a> : null}
    <div class="right">
      {connectionState === "connected" ? <span>{t("conn.live")}</span> : null}
    </div>
  </footer>;

  if (deferredExit === "detached") return <div class="app" ref={appRef}>
    <header class="brand"><BrandLogo /><span class="brand-label">{t("brand")}</span></header>
    <main class="startup-troubleshooting"><div role="status">{t("launcher.exitDeferred")}</div></main>
  </div>;

  if (desktop && model.data.coreManagement.value && conn !== "connected" && launcher
      && (launcher.phase === "starting" || launcher.phase === "failed" || launcher.failure?.kind === "exited_before_ready")) {
    return <div class="app" ref={appRef}>
      <header class="brand"><BrandLogo /><span class="brand-label">{t("brand")}</span></header>
      <StartupTroubleshooting key={launcher.phase} model={model} state={launcher} t={t} />
      {launcher.phase === "starting" ? <div class="startup-troubleshooting">
        <Button onClick={() => {
          if (!model.data.link.launcherAction("exit")) { setDeferredExit("not-sent"); return; }
          setDeferredExit("detached");
          model.data.link.stop();
        }}>{t("launcher.exit")}</Button>
        {deferredExit === "not-sent" ? <Notice tone="bad">{t("launcher.exitNotSent")}</Notice> : null}
      </div> : null}
    </div>;
  }

  return (
    <div class="app" ref={appRef}>
      <div class={context.prefs.value.navCollapsed ? "shell nav-collapsed" : "shell"} style={layoutWidthStyle(context.prefs.value)} ref={shellRef}>
        <LayoutSeparator side="left" label={t("threads.resizeSidebar")} controls="thread-sidebar"
          width={readSidebarWidth(context.prefs.value.sidebarWidth)} min={SIDEBAR_WIDTH_MIN} max={SIDEBAR_WIDTH_MAX}
          disabled={context.prefs.value.navCollapsed} onWidth={sidebarWidth => context.setPrefs({ sidebarWidth })} />
        <Sidebar {...(narrow ? dialog : {})} id="thread-sidebar" class="side" aria-label={t("threads.title")}>
          <div class="side-header">
            <div class="brand">
              <BrandLogo />
              <span class="brand-label">{t("brand")}</span>
              {narrow ? <Tooltip label={t("threads.close")}><Button variant="ghost" icon buttonRef={drawerClose} label={t("threads.close")} onClick={closeDrawer}><Icon role="settings.close" /></Button></Tooltip> : null}
            </div>
          </div>
          <div class="side-middle">
            {!(narrow && threadSelection.selecting) ? <nav class="nav" aria-label={t("nav.views")}>
              {conversationNav}
              {inboxNav}
              {moreItems.map((i) => <NavItem key={i.key} href={i.href} role={i.role} label={i.label} current={i.current} />)}
            </nav> : null}
            <div class="sidehead">
            <h2 id="sidebar-thread-list-heading" class="group-label" tabIndex={-1}>{t("threads.title")}</h2>
            {threadSelection.start()}
          </div>
          <div class="side-search">
            <div class="side-controls">
              <Field ariaLabel={t("threads.search")} placeholder={t("threads.search")} leading={<Icon role="thread.search" size="small" />} value={query} onInput={e => setQuery(e.currentTarget.value)} />
              <FilterMenu key={formatRoute(route)} label={t("sidebar.filters")} count={activeFilters.length} entries={filterEntries} data={model.data} canTag={canTag} canCwd={canCwd} />
              <Button variant="ghost" icon label={t("threads.new")} title={t("threads.new")} onClick={() => { setDrawer(false); void model.createThread(); }}><Icon role="thread.create" size="small" /></Button>
            </div>
            <FilterChips items={activeFilters.map(item => ({ ...item, removeLabel: t("sidebar.remove", { name: item.label }) }))} clearLabel={t("sidebar.clear")} onClear={() => { setFilters({}); setQuery(""); }} />
          </div>
          {threadSelection.bar()}
          <div class="side-list" ref={setSidebarPane} onFocusIn={(event) => {
            const target = event.target as HTMLElement;
            const link = target.closest<HTMLAnchorElement>('a[id^="thread-link-sidebar-"]') ?? target.closest<HTMLElement>("[data-thread-row]")?.querySelector<HTMLAnchorElement>('a[id^="thread-link-sidebar-"]');
            if (!link) return;
            rememberSidebarPosition(link.id);
            lastSidebarFocus.current = link.id;
          }} onFocusOut={(event) => {
            const next = event.relatedTarget;
            if (!(next instanceof Node) || !sidebarListRef.current?.contains(next)) lastSidebarFocus.current = undefined;
          }}>
            {model.data.activePartial.value ? <div class="side-search"><Notice tone="wait">{t("threads.activePartial")}</Notice><Button variant="ghost" onClick={() => void model.data.refreshActiveStatus()}>{t("action.retry")}</Button></div> : null}
            {model.data.pinnedError.value ? <div class="side-search"><Notice tone="bad">{t("common.readError", { message: model.data.pinnedError.value.message })}</Notice></div> : null}
            <div class="tree">
              {groups.map(group => {
                const label = t(group.key === "pins" ? "sidebar.pinned" : group.key === "archive" ? "sidebar.archive" : "sidebar.all");
                const open = !closedBands.includes(group.key);
                const fold = { open, show: t("sidebar.expand"), hide: t("sidebar.collapse"), showLabel: t("sidebar.expandGroup", { name: label }), hideLabel: t("sidebar.collapseGroup", { name: label }),
                  onToggle: () => setFold("sidebarClosedBands", group.key, open) };
                const pages = group.key === "archive" ? archive : list;
                const count = pages.loaded ? t("org.bandCount", { n: `${formatNumber(group.count, model.lang.value)}${lowerBound[group.key] ? "+" : ""}` }) : "";
                const treeName = count ? `${label}, ${count}` : label;
                const positions = siblingPositions(group.rows, !!lowerBound[group.key]);
                const childPages = (parentId: string, row?: SidebarRow) => model.data.childLists.value.get(model.data.childPageKey(group.key, parentId, row?.summary.archived_at ? "only" : group.key === "archive" ? "only" : "exclude"));
                const branch = sidebarProjection.branches.get(group.key)!;
                const entries = branch.entries;
                const groupBusy = (parentKey: string) => {
                  const row = group.rows.find(item => item.key === parentKey);
                  if (!row) return false;
                  const mode = row.summary.archived_at || group.key === "archive" ? "only" : "exclude";
                  const page = model.data.childLists.value.get(model.data.childPageKey(group.key, row.summary.thread_id, mode));
                  return !!(page?.loading || page?.loadingMore);
                };
                return <ThreadGroup key={group.key} label={label} count={count || (!pages.loaded && pages.loading ? <LoadingCount /> : "")} countLoading={!pages.loaded && pages.loading} fold={fold}>
                  {open && group.rows.length ? <SidebarTree name={treeName}>
                  {nestSidebarEntries(entries, (entry, entryIndex) => {
                    if (entry.kind === "footer") {
                      const footer = entry.footer;
                      const parent = group.rows.find(row => row.key === footer.occurrence)!;
                      const page = model.data.childLists.value.get(footer.pageKey);
                      const loading = !!(page?.loading || page?.loadingMore);
                      return <Button key={`more:${footer.occurrence}`} id={`thread-tree-more-${encodeURIComponent(footer.occurrence)}`} variant="ghost" role="treeitem"
                        aria-level={parent.depth + 2} aria-setsize={-1} aria-posinset={(page?.items.length ?? 0) + 1} tabIndex={-1}
                        disabled={!page || page.loading || page.loadingMore || !sidebarVisible}
                        onFocus={() => { focusedContinuation.current = footer.occurrence; }}
                        onBlur={() => { if (focusedContinuation.current === footer.occurrence) focusedContinuation.current = undefined; if (focusAfterMore.current?.actionOccurrence === footer.occurrence) { focusAfterMore.current = undefined; setContinuationResult(undefined); } }}
                        onClick={() => {
                          if (!page || page.loading || page.loadingMore) return;
                          const token = ++continuationToken.current;
                          focusAfterMore.current = { token, actionOccurrence: footer.occurrence, band: group.key, focused: document.activeElement === document.getElementById(`thread-tree-more-${encodeURIComponent(footer.occurrence)}`) };
                          void model.data.loadMoreParentChildren(group.key, footer.query.parent, footer.query.archiveMode).then(rows => {
                            if (focusAfterMore.current?.token === token && rows?.length) setContinuationResult({ token, occurrence: footer.occurrence, band: group.key, rows: rows.map(row => row.thread_id) });
                          });
                        }}>{loading ? t("common.loadingRows") : page?.error ? t("action.retry") : t("threads.more")}</Button>;
                    }
                    const index = entry.index;
                    const r = group.rows[index]!;
                    const id = r.summary.thread_id;
                    const expanded = openParents.includes(r.key);
                    const unread = model.sidebarUnread(r.summary);
                    const number = (value: number) => formatNumber(value, model.lang.value);
                    const page = childPages(id, r);
                    const counts = r.descendants || r.awaiting || r.running ? { ...(r.descendants ? { n: `${number(r.descendants)}${page?.nextCursor !== undefined ? "+" : ""}` } : {}), awaiting: number(r.awaiting), running: number(r.running) } : undefined;
                    return <ThreadItem key={r.key} sidebar treePosition={positions[index]} unread={unread} beforeLink={threadSelection.checkbox(id, r.summary.title, r.summary.archived_at !== undefined)} linkId={sidebarLinkId(r.key)}
                      href={formatRoute({ view: "conversation", threadId: id })} title={r.summary.title}
                      status={r.status} statusLabel={r.status ? statusLabel(t, r.status) : ""}
                      depth={r.depth} current={id === sidebarSelected} pending={r.pending} pendingExact={r.pendingExact} age={clockAge(sidebarClock, r.summary.updated_at)}
                      childrenFold={r.summary.has_children ? { count: counts?.n, awaiting: counts && r.awaiting ? counts.awaiting : undefined, running: counts && r.running ? counts.running : undefined, open: expanded,
                        label: r.descendants ? t("sidebar.children", counts!) : t("sidebar.childrenAvailable"),
                        awaitingLabel: t("sidebar.needsYou"), runningLabel: statusLabel(t, "running"),
                        onToggle: value => setFold("sidebarOpenParents", r.key, value) } : undefined}
                      onSelect={() => setDrawer(false)}
                      menu={{ label: t("thread.rowMenu"), entries: [{ key: "read-state", icon: unread ? "thread.markRead" : "thread.markUnread", label: t(unread ? "sidebar.markRead" : "sidebar.markUnread"), disabled: !r.summary.last_end_message?.node_id, onSelect: () => model.markSidebarUnread(id, !unread) }, ...threadMenuEntries(model, r.summary,
                        target => setDeleteThread({ threadId: target.thread_id, rowKey: r.key }), { ...(canTag ? { onEditTags: () => editThreadTags(id) } : {}), ...(model.data.capabilities.value.includes(CAPABILITY_REPARENT) ? { onMove: () => { model.threadActions.pickParent(id, r.summary.title, r.summary.parent_thread_id); setDrawer(false); } } : {}) })] }} />;
                  }, occurrence => {
                    const row = group.rows.find(item => item.key === occurrence)!;
                    return { label: row.summary.title, busy: groupBusy(occurrence) };
                  })}
                  </SidebarTree> : null}
                  {/* Each paged band ends with its own Show more, so All's does not sit under Archive; `.side-note` gives it the rows' space-8 inset. */}
                  {open && group.key !== "pins" && pages.nextCursor ? <div class="side-note">{(group.key === "archive" ? model.data.canLoadMoreArchived() : model.data.canLoadMoreThreads())
                    ? <Button disabled={pages.loadingMore} onClick={() => void (group.key === "archive" ? model.data.loadMoreArchived() : model.data.loadMoreThreads())}>{t("threads.more")}</Button>
                    : t("threads.capped")}</div> : null}
                </ThreadGroup>;
              })}
            </div>
            {!list.loaded && list.loading ? <LoadingRows label={t("common.loading")} rows={2} /> : null}
            {list.loaded && list.items.length === 0 && !list.nextCursor ? <div class="side-note">{query || activeFilters.length ? t("threads.noMatch") : t("threads.empty")}</div> : null}
          </div>
          </div>
          <ShellFooter side="left"><ShellToggle panel={false} expanded={!context.prefs.value.navCollapsed} label={context.prefs.value.navCollapsed ? t("nav.expand") : t("nav.collapse")} title={`${context.prefs.value.navCollapsed ? t("nav.expand") : t("nav.collapse")} (Cmd/Ctrl+B)`} onClick={() => context.setPrefs({ navCollapsed: !context.prefs.value.navCollapsed })} /></ShellFooter>
        </Sidebar>
        <div class="main">
          {route.view === "conversation" ? <ThreadHeader key={selected} model={model} settings={settings} onSettings={() => setSettings(!settings)} listButtonRef={drawerOpener} onList={() => setDrawer(true)} onDelete={(threadId) => setDeleteThread({ threadId, rowKey: threadId })} onEditTags={threadId => { editThreadTags(threadId); setDrawer(false); }} /> : <header class="top">
            <span class="menu"><Button variant="ghost" icon label={t("threads.open")} buttonRef={drawerOpener} onClick={() => setDrawer(true)}><Icon role="nav.openThreadList" /></Button></span>
            <div class="crumb"><b>{title ?? ""}</b></div>
            <div class="right"><Button variant="ghost" icon label={settings ? t("settings.close") : t("settings.open")} aria-expanded={settings} data-settings-toggle onClick={() => setSettings(!settings)}><Icon role="settings.applicationPanel" /></Button></div>
          </header>}
          {settings ? <Settings context={context} onClose={() => setSettings(false)} /> : null}
          <div class="alerts">
            {conn === "authNeeded" ? <AuthPrompt context={context} /> : null}
            <CoreBanner model={model} />
            {conn === "ownerDown" && !model.data.coreManagement.value ? <Notice tone="wait">{t("banner.ownerDown")}</Notice> : null}
            {conn === "connected" && launcher?.setup_warning ? <SetupWarning t={t} warning={launcher.setup_warning} dataDir={model.data.dataDir.value} log={launcher.studio_log} /> : null}
            {desktopDiagnostic ? <Notice tone="wait">{desktopDiagnostic}</Notice> : null}
            {model.threadOpenError.value ? <Notice tone="wait">{model.threadOpenError.value}</Notice> : null}
            {model.actionError.value ? <Notice tone={model.actionError.value.kind === "error" ? "bad" : undefined}>{model.actionError.value.text}</Notice> : null}
            {tagEditorId ? <ThreadTagEditor model={model} threadId={tagEditorId} /> : null}
            {model.threadActions.move.value.kind !== "idle" ? <ThreadMovePicker model={model} /> : null}
          </div>
          {threadSelection.dialog(id => sidebarRows.find(row => row.thread_id === id)?.title)}
          {deleteThread ? <ThreadDeleteDialog key={deleteThread.threadId} model={model} target={deleteThread} getReturnFocusTarget={id => resolveSidebarLink(sidebarLinkId(deleteThread.rowKey), id)} onClose={() => setDeleteThread(undefined)} /> : null}
          <section class="view" aria-label={title}>
            <AppsHost context={context} />
            {route.view === "apps" ? null : route.view === "conversation" ? <Conversation model={model} panelCollapsed={context.prefs.value.panelCollapsed} rightPanelWidth={context.prefs.value.rightPanelWidth} onPanelWidth={rightPanelWidth => context.setPrefs({ rightPanelWidth })} phonePanel={!!selected && phonePanel === selected} onTogglePhonePanel={togglePanelSheet} onClosePhonePanel={() => setPhonePanel(undefined)} onOpenPhonePanel={() => setPhonePanel(selected)} /> : route.view === "inbox" ? <Inbox model={model} /> : route.view === "analytics" ? <Analytics context={context} /> : route.view === "branches" ? <Branches model={model} /> : route.view === "setup" ? <Setup context={context} /> : <SettingsView context={context} />}
          </section>
          {statusFooter}
          <nav class="tabbar" aria-label={t("nav.views")}>
            {inboxNav}
            {conversationNav}
            <MoreMenu label={t("nav.more")} items={moreItems} />
          </nav>
        </div>
      </div>
    </div>
  );
}

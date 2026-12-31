import { displayThreadTitle } from "../../../ui-core/src/threads";
import { countFact, type CountFact } from "../system/components/StableValue";
import { LoadingRows } from "../system/components/LoadingRows";
import { OwnerThreadSelection } from "../layout/owner-thread-selection";
import { useContext } from "preact/hooks";
import { useShellExtent } from "../system/shell-extent";
import { ShellPriority } from "./ShellPriority";
import type { ComponentChildren, ComponentProps, Ref } from "preact";
import type { Lang, Translate } from "../../../ui-core/src/i18n";
import { BrandLogo } from "../system/components/BrandLogo";
import { Button, IconButton } from "../system/components/Button";
import { Icon } from "../system/components/Icon";
import { ThreadGroup } from "../system/components/ThreadGroup";
import { Tooltip } from "../system/components/Tooltip";
import { ModalOverlaySlot } from "../system/components/OverlayHost";
import type { SidebarOccurrence } from "../../../ui-core/src/sidebar";
import { formatRoute, type ThreadPresentation } from "../../../ui-core/src";
import { ThreadItem } from "../system/components/ThreadItem";
import { NavItem } from "../system/components/NavItem";
import { SidebarTree } from "./SidebarTree";

export function AppFrame({ collapsed, shellRef, style, children }: { collapsed?: boolean; shellRef: Ref<HTMLDivElement>; style: ComponentProps<"div">["style"]; children: ComponentChildren }) {
  return <div class={collapsed ? "shell nav-collapsed" : "shell"} style={style} ref={shellRef}>{children}</div>;
}

export function AppSidebar({ narrow, showDestinations, dialog, t, closeRef, onClose, destinations, children, apps, appsHidden, footer, separator, feedback }: {
  narrow: boolean; showDestinations: boolean; dialog: ComponentProps<"dialog">; t: Translate; closeRef: Ref<HTMLButtonElement>; onClose(): void;
  destinations: readonly (Omit<ComponentProps<typeof NavItem>, "onSelect"> & { key: string })[]; children: ComponentChildren; apps?: ComponentChildren; appsHidden?: boolean; footer: ComponentChildren; separator?: ComponentChildren; feedback?: ComponentChildren;
}) {
  const content = <>
    <div class="side-body">
    <div class="side-header">
      <div class="brand">
        <BrandLogo />
        <span class="brand-label">{t("brand")}</span>
        {narrow ? <IconButton glyph="settings.close" buttonRef={closeRef} label={t("threads.close")} onClick={onClose} /> : null}
      </div>
    </div>
    <ShellPriority sidebar slots={apps} hidden={appsHidden}>
      <AppSidebarContent showDestinations={showDestinations} narrow={narrow} t={t} onClose={onClose} destinations={destinations}>
        {children}
      </AppSidebarContent>
    </ShellPriority>
    {/* The Thread list's failure stands at its foot and takes its room from the scrolling area (Studio 653). */}
    {feedback ? <div class="side-feedback">{feedback}</div> : null}
    </div>
    {footer}
    {separator}
    {narrow ? <ModalOverlaySlot /> : null}
  </>;
  const attributes = { id: "thread-sidebar", class: "side", "aria-label": t("threads.title") };
  return narrow ? <dialog {...dialog} {...attributes}>{content}</dialog> : <aside {...attributes}>{content}</aside>;
}

export function AppSidebarContent({showDestinations, narrow, t, onClose, destinations, children}: Pick<ComponentProps<typeof AppSidebar>, "showDestinations" | "narrow" | "t" | "onClose" | "destinations" | "children">) {
  const nav = useShellExtent<HTMLElement>("leading");
  return <div class="side-middle">
    {showDestinations ? <nav ref={nav} class="nav" aria-label={t("nav.views")}>{destinations.map(({key, ...item}) => <NavItem key={key} {...item} onSelect={narrow ? onClose : undefined} />)}</nav> : null}
    <div class="side-region">{children}</div>
  </div>;
}

/** The Threads section's heading and selection menu. The layout owner renders it inside the Threads section, never above the arrangeable region. */
export function ThreadsHeading({ t, selection, owner }: { t: Translate; selection: ComponentChildren; owner: boolean }) {
  const heading = useShellExtent<HTMLDivElement>("leading");
  return <div ref={owner ? heading : undefined} class="sidehead">
    <h2 id={owner ? "sidebar-thread-list-heading" : undefined} class="group-label" tabIndex={-1}>{t("threads.title")}</h2>
    {selection}
  </div>;
}

export function AppSidebarTools({children}: {children: ComponentChildren}) {
  const extent = useShellExtent<HTMLDivElement>("leading");
  return <div class="side-search" ref={extent}>{children}</div>;
}

export function AppSidebarBand({ label, count, lang, partial, loading, open, onFold, t, rows, continuation }: {
  label: string; count?: CountFact; lang?: Lang; partial?: boolean; loading: boolean; open: boolean; onFold(add: boolean): void;
  t: Translate; rows?: ComponentChildren; continuation?: ComponentChildren;
}) {
  const fold = { open, show: t("sidebar.expand"), hide: t("sidebar.collapse"), onToggle: () => onFold(open) };
  return <ThreadGroup level={2} label={label} count={count} countCaption={n => t("org.bandCount", { n })} lowerBoundLabel={value => t("org.bandCountMinimum", { value })} locale={lang} countPartial={partial ? t("threads.activePartial") : undefined} countLoading={loading}
    fold={fold}>
    {open && rows ? <SidebarTree name={label}>{rows}</SidebarTree> : null}
    {open ? continuation : null}
  </ThreadGroup>;
}

export function AppSidebarListStatus({ loading, empty, filtered, t }: { loading: boolean; empty: boolean; filtered: boolean; t: Translate }) {
  return <>{loading ? <LoadingRows label={t("common.loading")} rows={2} /> : null}
    {empty ? <div class="side-note">{filtered ? t("threads.noMatch") : t("threads.empty")}</div> : null}</>;
}

export const sidebarLinkId = (key: string) => `thread-link-sidebar-${encodeURIComponent(key)}`;

type OccurrenceRowProps = Pick<ComponentProps<typeof ThreadItem>, "age" | "beforeLink" | "group" | "menu" | "onSelect" | "unread" | "shellLeading">;
export function AppSidebarOccurrence({ node, presentation, firstLoading, selected, t, lang, onFold, blockedBy, command, ...slots }: OccurrenceRowProps & {
  node: SidebarOccurrence; presentation: ThreadPresentation; firstLoading: boolean; selected?: string; t: Translate;
  lang: Lang; onFold(open: boolean): void;
  /** The row opens by this command, not by a route (another owner, or Needs you). */
  command?(id: string): void; blockedBy?: string;
}) {
  const selection = useContext(OwnerThreadSelection);
  const { occurrence, member, position } = node;
  const id = member.thread_id;
  const { summary: live, awaiting } = presentation;
  const status = presentation.category;
  const count = node.totals?.count;
  const running = node.totals?.running;
  return <ThreadItem {...slots} blockedBy={blockedBy} onSelect={event => {
    if (command) { event.preventDefault(); command(id); return; }
    if (selection && !selection.active && !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault(); selection.open(selection.threadContext(id));
    }
    slots.onSelect?.(event);
  }} sidebar treePosition={position} linkId={sidebarLinkId(occurrence)}
    href={command ? undefined : formatRoute({ view: "conversation", threadId: id })} title={displayThreadTitle(t, live) ?? id}
    status={status?.mark} statusLabel={status ? t(status.word) : ""}
    depth={node.depth} current={id === selected && selection?.active !== false} pending={countFact(awaiting)}
    lang={lang}
    childrenFold={node.childAvailable ? { locale: lang, count: count === undefined ? undefined : countFact(count), awaiting: node.awaiting.count ? countFact(node.awaiting) : undefined, urgency: node.urgency, running: running === undefined ? undefined : countFact(running), open: node.expanded, loading: firstLoading,
      label: t("sidebar.childrenAvailable"), captions: { total: n => t("sidebar.children", { n }), awaiting: n => t("sidebar.childrenAwaiting", { n }), running: n => t("sidebar.childrenRunning", { n }) },
      onToggle: onFold } : undefined} />;
}

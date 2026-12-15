import { CountBadge, type CountFact } from "../StableValue";
import { fullCount } from "../StableValue/spelling";
import { useShellExtent } from "../../shell-extent";
import { isImeKeydown, translator, type Lang } from "../../../../../ui-core/src";
import type { StatusKey } from "../../../../../ui-core/src";
import { StatusMark } from "../StatusMark";
import { ChildrenChip, type ChildrenChipProps } from "../ChildrenChip";
import type { ComponentChildren, ComponentProps, JSX } from "preact";
import { Button } from "../Button";
import { LoadingCount } from "../LoadingRows";
import { ThreadListRow } from "../ListRow";
import type { MenuEntry } from "../Menu";

const threadItemDepthClass = (depth: number) => `thread-item-depth-${Math.min(depth, 3)}`;

type ContinuationProps = Omit<Extract<ComponentProps<typeof Button>, { href?: never }>, "class" | "role" | "variant">;
export function ThreadItemContinuation({ depth, ...props }: ContinuationProps & { depth: number }) {
  return <Button {...props} variant="list-action" role="treeitem" class={`thread-tree-continuation ${threadItemDepthClass(depth)}`} />;
}

export function ThreadItemLoadingRows({ depth, rows }: { depth: number; rows: number }) {
  return <div aria-hidden="true">{Array.from({ length: rows }, (_, i) => <div key={i} class={`thread-loading-skeleton ${threadItemDepthClass(depth)}`}><LoadingCount rowPlaceholder /></div>)}</div>;
}

export function ThreadItem(props: { href: string; linkId?: string; shellLeading?: boolean; title: string; status: StatusKey | undefined; statusLabel: string; depth: number; treePosition?: { setsize: number; posinset: number }; group?: ComponentChildren; current: boolean; pending?: CountFact; lang?: Lang; childrenFold?: ChildrenChipProps; sidebar?: boolean; beforeLink?: ComponentChildren; unread?: boolean; age?: ComponentChildren; onSelect?: JSX.MouseEventHandler<HTMLAnchorElement>; menu?: { label: string; entries: MenuEntry[] } }) {
  const extent = useShellExtent<HTMLAnchorElement>("leading", props.shellLeading ?? false);
  const lang = props.lang ?? "en";
  const pendingNumeral = fullCount(props.pending, lang);
  const linkLabel = pendingNumeral
    ? [props.title, props.status ? props.statusLabel : undefined, translator(lang)("sidebar.ownQuestions", { n: pendingNumeral })].filter(Boolean).join(lang === "ja" ? "、" : ", ")
    : undefined;
  const depthClass = props.sidebar && props.depth > 0 ? ` ${threadItemDepthClass(props.depth)}` : "";
  const link = <ThreadListRow rowProps={{ class: `thread-item-root${props.depth > 0 ? " thread-item-child" : ""}${props.current ? " current" : ""}${depthClass}` }} sidebar={props.sidebar} selected={props.current} menu={props.menu}>{props.beforeLink}{props.sidebar && <span class="thread-item-disclosure">{props.childrenFold ? <ChildrenChip {...props.childrenFold} leading /> : null}</span>}<a id={props.linkId} class="tree-link" ref={extent} href={props.href} tabIndex={props.treePosition ? -1 : undefined}
    aria-label={linkLabel} aria-current={props.current ? "true" : undefined} onClick={props.onSelect} onKeyDown={event => {
    if (!props.treePosition && props.childrenFold?.onToggle && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault(); props.childrenFold.onToggle(event.key === "ArrowRight");
    }
  }}>{!props.sidebar && props.status ? <StatusMark status={props.status} label={props.statusLabel} word={false} /> : null}{props.sidebar && props.unread ? <strong class="thread-item-name" data-icon-label={props.status ? "" : undefined} data-unread>{props.title}</strong> : <span class="thread-item-name" data-icon-label={props.status ? "" : undefined}>{props.title}</span>}<span class="thread-item-pending" aria-hidden="true"><CountBadge count={props.pending} />{props.sidebar && <CountBadge reserve />}</span>{props.sidebar && (props.status ? <StatusMark status={props.status} label={props.statusLabel} word={false} /> : <span class="thread-item-status-placeholder" aria-hidden="true" />)}</a>{!props.sidebar && props.childrenFold ? <ChildrenChip {...props.childrenFold} /> : null}{props.age || props.sidebar ? <span class="thread-item-age">{props.age}</span> : null}</ThreadListRow>;
  if (!props.treePosition) return link;
  return <div class="thread-tree-item" id={`${props.linkId}-item`} role="treeitem" tabIndex={-1} aria-labelledby={props.linkId}
    aria-level={props.depth + 1} aria-expanded={props.childrenFold?.open} aria-current={props.current ? "true" : undefined}
    aria-setsize={props.treePosition.setsize} aria-posinset={props.treePosition.posinset} onKeyDown={event => {
      if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey || isImeKeydown(event)) return;
      if (event.key === "Enter") {
        event.preventDefault(); event.currentTarget.querySelector<HTMLAnchorElement>(".tree-link")?.click(); return;
      }
      const fold = props.childrenFold;
      if (!fold?.onToggle || (event.key !== "ArrowLeft" && event.key !== "ArrowRight") || (event.key === "ArrowRight") === fold.open) return;
      event.preventDefault(); fold.onToggle(event.key === "ArrowRight");
    }}>{link}{props.group}</div>;
}

export function ThreadItemLoadingAnnouncement({ message }: { message: string }) {
  return <div class="thread-loading-announcement" aria-live="polite">{message}</div>;
}

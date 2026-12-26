import { CompactCountBadge, CountBadge, type CountFact } from "../StableValue";
import { fullCount } from "../StableValue/spelling";
import { useShellExtent } from "../../shell-extent";
import { isImeKeydown, translator, type Lang, type Translate } from "../../../../../ui-core/src";
import type { StatusKey } from "../../../../../ui-core/src";
import { StatusMark } from "../StatusMark";
import { ChildrenChip, type ChildrenChipProps } from "../ChildrenChip";
import type { ComponentChildren, ComponentProps, JSX } from "preact";
import { Button, ContinuationButton } from "../Button";
import { LoadingCount } from "../LoadingRows";
import { ThreadListRow } from "../ListRow";
import { useId } from "preact/hooks";
import type { MenuEntry } from "../Menu";

const visualDepth = (depth: number) => ({ "--thread-visual-depth": Math.min(depth, 3) });

type ContinuationProps = Omit<Extract<ComponentProps<typeof Button>, { href?: never }>, "class" | "role" | "variant" | "panelLink">;
/** A child list's continuation: Show more in the list-action form, Retry after a failed read in the retry form (Studio issue 624).
 * The caller's words label Show more; the Retry draws its own fixed Retry key (Studio issue 658). */
export function ThreadItemContinuation({ retry, t, children, ...props }: ContinuationProps & { retry: boolean; t: Translate }) {
  return <ContinuationButton {...props} retry={retry} t={t} role="treeitem" class="thread-tree-continuation">{children}</ContinuationButton>;
}

/** An expanded group's status line (its child read failed, or waits for the connection): its words start where the
 * continuation's words start, whether or not a Retry is shown (Studio issue 634). */
export function ThreadItemGroupStatus({ children }: { children: ComponentChildren }) {
  return <div role="status" class="thread-tree-group-status">{children}</div>;
}

export function ThreadItemLoadingRows({ rows }: { rows: number }) {
  return <div aria-hidden="true">{Array.from({ length: rows }, (_, i) => <div key={i} class="thread-loading-skeleton"><LoadingCount rowPlaceholder /></div>)}</div>;
}

export function ThreadItem(props: { href?: string; /** The row stays and opens nothing; the id of the mark that says why. */ blockedBy?: string; linkId?: string; shellLeading?: boolean; title: string; status: StatusKey | undefined; statusLabel: string; depth: number; treePosition?: { setsize: number; posinset: number }; group?: ComponentChildren; current: boolean; pending?: CountFact; lang?: Lang; childrenFold?: ChildrenChipProps; sidebar?: boolean; beforeLink?: ComponentChildren; unread?: boolean; age?: ComponentChildren; onSelect?: JSX.MouseEventHandler<HTMLAnchorElement>; menu?: { label: string; entries: MenuEntry[] } }) {
  const extent = useShellExtent<HTMLAnchorElement>("leading", props.shellLeading ?? false);
  const lang = props.lang ?? "en";
  const pendingNumeral = fullCount(props.pending, lang);
  // Names are the visible text in visual order (Studio 559): title, pending badge, age. Status
  // and the full question count describe the row.
  const id = useId();
  const questions = pendingNumeral ? translator(lang)("sidebar.ownQuestions", { n: pendingNumeral }) : undefined;
  const facts = [props.treePosition && props.status ? props.statusLabel : undefined, questions].filter(Boolean).join(lang === "ja" ? "、" : ", ");
  const name = [`${id}-name`, pendingNumeral ? `${id}-badge` : undefined, props.age ? `${id}-age` : undefined].filter(Boolean).join(" ");
  const link = <ThreadListRow rowProps={{ class: `thread-item-root${props.depth > 0 ? " thread-item-child" : ""}${props.current ? " current" : ""}`, style: props.sidebar && !props.treePosition ? visualDepth(props.depth) : undefined }} sidebar={props.sidebar} selected={props.current} menu={props.menu}>{props.beforeLink}{props.sidebar && <span class="thread-item-disclosure">{props.childrenFold ? <ChildrenChip {...props.childrenFold} /> : null}</span>}<a id={props.linkId} class="tree-link" ref={extent} href={props.href} tabIndex={props.treePosition ? -1 : undefined}
    aria-disabled={props.blockedBy ? true : undefined} aria-describedby={!props.treePosition ? [facts ? `${id}-facts` : undefined, props.blockedBy].filter(Boolean).join(" ") || undefined : undefined} aria-current={props.current ? "true" : undefined} onClick={props.blockedBy ? event => event.preventDefault() : props.onSelect} onKeyDown={event => {
    if (!props.treePosition && props.childrenFold?.onToggle && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault(); props.childrenFold.onToggle(event.key === "ArrowRight");
    }
  }}>{!props.sidebar && props.status ? <StatusMark status={props.status} label={props.statusLabel} word={false} /> : null}{props.sidebar && props.unread ? <strong id={`${id}-name`} class="thread-item-name" data-icon-label={props.status ? "" : undefined} data-unread>{props.title}</strong> : <span id={`${id}-name`} class="thread-item-name" data-icon-label={props.status ? "" : undefined}>{props.title}</span>}<span id={`${id}-badge`} class="thread-item-pending" aria-hidden="true">{props.sidebar ? <CompactCountBadge count={props.pending} /> : <CountBadge count={props.pending} />}</span>{props.sidebar && (props.status ? <StatusMark status={props.status} label={props.statusLabel} word={false} /> : <span class="thread-item-status-placeholder" aria-hidden="true" />)}</a>{!props.sidebar && props.childrenFold ? <ChildrenChip {...props.childrenFold} /> : null}{props.age || props.sidebar ? <span id={`${id}-age`} class="thread-item-age">{props.age}</span> : null}{facts ? <span id={`${id}-facts`} hidden>{facts}</span> : null}</ThreadListRow>;
  if (!props.treePosition) return link;
  return <div class="thread-tree-item" style={visualDepth(props.depth)} id={`${props.linkId}-item`} role="treeitem" tabIndex={-1} aria-labelledby={name} aria-disabled={props.blockedBy ? true : undefined} aria-describedby={[facts ? `${id}-facts` : undefined, props.blockedBy].filter(Boolean).join(" ") || undefined}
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

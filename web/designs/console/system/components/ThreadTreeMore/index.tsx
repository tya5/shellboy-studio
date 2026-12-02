import { Button } from "../Button";

export function ThreadTreeMore(props: { id?: string; label: string; depth: number; position: number; disabled: boolean; busy?: boolean; onBlur?: () => void; onFocus?: () => void; onMore: () => void }) {
  return <Button id={props.id} variant="ghost" class="thread-tree-more" data-depth={Math.min(props.depth, 3)} role="treeitem"
    aria-level={props.depth + 1} aria-busy={props.busy || undefined} onBlur={props.onBlur} onFocus={props.onFocus} aria-setsize={-1} aria-posinset={props.position} tabIndex={-1}
    disabled={props.disabled} onClick={props.onMore}>{props.label}</Button>;
}

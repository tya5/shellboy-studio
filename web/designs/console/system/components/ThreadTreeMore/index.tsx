import { Button } from "../Button";

export function ThreadTreeMore(props: { label: string; depth: number; position: number; disabled: boolean; onMore: () => void }) {
  return <Button variant="ghost" class="thread-tree-more" data-depth={Math.min(props.depth, 3)} role="treeitem"
    aria-level={props.depth + 1} aria-setsize={-1} aria-posinset={props.position} tabIndex={-1}
    disabled={props.disabled} onClick={props.onMore}>{props.label}</Button>;
}

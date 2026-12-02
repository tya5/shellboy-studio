import { Button } from "../Button";

export function ThreadTreeMore(props: { id?: string; label: string; depth: number; position: number; disabled: boolean; onMore: () => void }) {
  return <Button id={props.id} variant="ghost" class="thread-tree-more" data-depth={Math.min(props.depth, 3)} role="treeitem"
    aria-level={props.depth + 1} aria-setsize={-1} aria-posinset={props.position} tabIndex={-1}
    disabled={props.disabled} onClick={props.onMore} onKeyDown={event => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); props.onMore(); }
    }}>{props.label}</Button>;
}

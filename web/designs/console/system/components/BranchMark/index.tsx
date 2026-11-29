import { Icon } from "../Icon";

/** A small link on a conversation row where branches leave. */
export function BranchMark({ href, label }: { href: string; label: string }) {
  return (
    <a class="bmark" href={href}>
      <Icon role="branch.mark" size="small" />
      <span data-icon-label="">{label}</span>
    </a>
  );
}

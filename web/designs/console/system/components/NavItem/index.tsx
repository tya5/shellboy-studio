import { CountBadge, type CountFact } from "../StableValue";
import { fullCount } from "../StableValue/spelling";
import { Icon, type IconRole } from "../Icon";

export function NavItem({ href, role, label, current, count, onSelect }: { href: string; role: IconRole; label: string; current: boolean; count?: CountFact; onSelect?: () => void }) {
  const full = fullCount(count);
  return (
    <a class="nav-item" href={href} aria-current={current ? "page" : undefined} aria-label={full ? `${label}, ${full}` : label} title={label} onClick={event => {
      if (!event.defaultPrevented && event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) onSelect?.();
    }}>
      <Icon role={role} />
      <span class="nav-label" data-icon-label="">{label}</span>
      <span class="nav-count-slot"><CountBadge count={count} /></span>
    </a>
  );
}

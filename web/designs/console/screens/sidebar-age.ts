import { elapsedSeconds } from "../../../ui-core/src/format";

/** Compact age, at most three glyphs, saturating at 99y. */
export function formatSidebarAge(iso: string | undefined, nowMs: number): string | undefined {
  const s = elapsedSeconds(iso, nowMs);
  if (s === undefined) return undefined;
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  const days = Math.floor(s / 86400);
  if (days < 7) return `${days}d`;
  if (days < 52 * 7) return `${Math.floor(days / 7)}w`;
  return `${Math.min(99, Math.max(1, Math.floor(days / 365)))}y`;
}


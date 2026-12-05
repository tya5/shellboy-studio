/** Expose the unabridged value as real text, not an accessible name on a span. */
export function CompactValue({ compact, exact }: { compact: string; exact: string }) {
  if (compact === exact) return <>{exact}</>;
  return <><span aria-hidden="true" title={exact}>{compact}</span><span class="compact-value-exact">{exact}</span></>;
}

/** A link that leaves Studio. `name` is the full accessible name when the visible words need their subject. */
export function External({ href, name, children }: { href: string; name?: string | undefined; children: string }) {
  return <a class="nav-link" href={href} aria-label={name} target="_blank" rel="noreferrer noopener">{children}</a>;
}

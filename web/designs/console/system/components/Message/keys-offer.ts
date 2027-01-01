import type { Token } from "markdown-it";
import type { KeysOffer } from "../../../../../ui-core/src/kept-keys";
import { CONTENT_DIGEST, PROPOSAL_SLUG } from "../../../../../ui-core/src/studio-choice";

export function keysOffer(text: string, tokens: readonly Token[]): KeysOffer | undefined {
  const [open, inline, close] = tokens.slice(-3);
  if (open?.type !== "paragraph_open" || open.level !== 0 || inline?.type !== "inline" || close?.type !== "paragraph_close") return;
  if (!open.map || text.split(/\r\n?|\n/).slice(open.map[1]).some(line => !/^[\t ]*$/.test(line))) return;
  const children = inline.children;
  if (children?.length !== 3) return;
  const [link, body, end] = children;
  if (link?.type !== "link_open" || body?.type !== "text" || end?.type !== "link_close") return;
  const href = link.attrGet("href");
  // Tokens prove the structure; the original destination must not have been normalized.
  if (typeof href !== "string" || !inline.content.startsWith("[") || !inline.content.endsWith(`](${href})`)) return;
  const match = /^shellboy-keys:([^?]+)\?rev=(.+)$/.exec(href);
  if (!match || !PROPOSAL_SLUG.test(match[1]!) || !CONTENT_DIGEST.test(match[2]!)) return;
  const label = body.content;
  if (!label || label.trim() !== label || [...label].length > 64 || /[<>\p{Cc}\p{Cs}\p{Bidi_Control}\u2028\u2029]/u.test(label)) return;
  return { slug: match[1]!, digest: match[2]!, label };
}

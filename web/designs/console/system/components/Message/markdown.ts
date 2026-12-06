// Markdown to HTML. Model text cannot inject markup: html and linkify are off.
// Loaded on demand; until then the text is shown as it is.
import MarkdownIt, { type Token } from "markdown-it";

import { fileDestination } from "./file-destination";

type DestinationKind = "web" | "mail" | "app" | "file" | "rejected";

function destinationKind(url: unknown): DestinationKind {
  if (typeof url !== "string") return "rejected";
  const href = url.trim();
  if (/^https?:/i.test(href)) return "web";
  if (/^mailto:/i.test(href)) return "mail";
  if (/^shellboy-app:/i.test(href)) return "app";
  return fileDestination(href) === undefined ? "rejected" : "file";
}

function hasImageDestination(token: Token): boolean {
  const src = token.attrGet("src");
  const kind = destinationKind(src);
  return kind === "file" || (kind === "web" && typeof src === "string" && /^https:\/\//i.test(src));
}

const ALT_ONLY = Object.freeze({});

export function createRenderer(): (text: string, externalImages?: boolean) => string {
  const md = new MarkdownIt({ html: false, linkify: false, breaks: false });
  md.validateLink = (url) => destinationKind(url) !== "rejected";
  // Move actionable images outside links, balancing emphasis across each split.
  md.core.ruler.push("image_destinations", state => {
    for (const block of state.tokens) {
      const inline = block.children;
      if (!inline?.some(token => token.type === "image" && hasImageDestination(token))) continue;
      const result: Token[] = [];
      for (let i = 0; i < inline.length; i++) {
        const open = inline[i]!;
        if (open.type !== "link_open") { result.push(open); continue; }
        const end = inline.findIndex((token, index) => index > i && token.type === "link_close" && token.level === open.level);
        if (end < 0) { result.push(open); continue; }
        const content = inline.slice(i + 1, end);
        const close = inline[end]!;
        const clone = (token: Token) => Object.assign(new state.Token(token.type, token.tag, token.nesting), token);
        let span: Token[] = [];
        const formats: Token[] = [];
        const flush = () => {
          if (span.some(token => token.nesting === 0 && (token.type !== "text" || token.content.trim()))) {
            result.push(clone(open), ...span);
            for (const token of [...formats].reverse()) {
              result.push(new state.Token(token.type.replace(/_open$/, "_close"), token.tag, -1));
            }
            result.push(clone(close));
          } else {
            result.push(...span.filter(token => token.nesting === 0));
          }
        };
        let nestedLink = 0;
        let split = false;
        for (const token of content) {
          if (token.type === "image" && !nestedLink && hasImageDestination(token)) {
            flush();
            result.push(token);
            span = [...formats];
            split = true;
            continue;
          }
          if (token.type === "link_open") nestedLink++;
          if (token.type === "link_close") nestedLink--;
          if (token.nesting === 1) formats.push(token);
          if (token.nesting === -1) formats.pop();
          span.push(token);
        }
        if (split) flush();
        else result.push(open, ...content, close);
        i = end;
      }
      block.children = result;
    }
  });
  const escape = md.utils.escapeHtml;
  md.renderer.rules.fence = (tokens, i) =>
    `<div class="message-code" data-copy><pre><code>${escape(tokens[i]!.content)}</code></pre></div>`;
  md.renderer.rules.code_block = md.renderer.rules.fence;

  const spans = new WeakSet<Token>();
  const textLinks = new WeakSet<Token>();
  md.renderer.rules.link_open = (tokens, i, options, env, self) => {
    if (env === ALT_ONLY) return "";
    const token = tokens[i]!;
    if (spans.has(token)) return "<span>";
    const href = token.attrGet("href");
    const kind = destinationKind(href);
    if (typeof href === "string" && (kind === "app" || kind === "file")) {
      if (token.markup === "autolink") {
        textLinks.add(tokens[i + 2]!); // Markdown-it emits open, text, close for autolinks.
        return "";
      }
      // Inert placeholder for Conversation; nested autolinks are label text, not controls.
      for (let j = i + 1; j < tokens.length; j++) {
        const part = tokens[j]!;
        if (part.type === "link_close") {
          spans.add(part);
          if (part.level === token.level) break;
        } else if (part.type === "link_open") spans.add(part);
      }
      return `<span data-studio-${kind}="${escape(href)}">`;
    }
    token.attrSet("target", "_blank");
    token.attrSet("rel", "noopener noreferrer");
    return self.renderToken(tokens, i, options);
  };
  md.renderer.rules.link_close = (tokens, i, options, env, self) =>
    env === ALT_ONLY || textLinks.has(tokens[i]!) ? "" : spans.has(tokens[i]!) ? "</span>" : self.renderToken(tokens, i, options);
  const webImage = md.renderer.rules.image!;
  md.renderer.rules.image = (tokens, i, options, env, self) => {
    const token = tokens[i]!;
    const src = token.attrGet("src");
    const alt = () => self.renderInline(token.children ?? [], options, ALT_ONLY);
    if (env === ALT_ONLY || typeof src !== "string") return alt();
    const kind = destinationKind(src);
    if (!hasImageDestination(token)) return alt();
    if (kind === "file") {
      const plain = self.renderInlineAsText(token.children ?? [], options, ALT_ONLY);
      const title = token.attrGet("title");
      return `<span data-studio-local-image="${escape(src)}" data-alt="${escape(plain)}"${typeof title === "string" ? ` title="${escape(title)}"` : ""}>${alt()}</span>`;
    }
    const wrap = (html: string) => `<a href="${escape(src)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${html}</a>`;
    if (env?.externalImages === false) return wrap(alt() || escape(src));
    token.attrSet("loading", "lazy");
    token.attrSet("referrerpolicy", "no-referrer");
    return wrap(webImage(tokens, i, options, env, self));
  };
  return (text, externalImages = true) => md.render(text, { externalImages });
}

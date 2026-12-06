// Markdown to HTML. Model text cannot inject markup: html and linkify are off.
// Loaded on demand; until then the text is shown as it is.
import MarkdownIt, { type StateInline, type Token } from "markdown-it";

const APP_LINK = /^#\/apps\//;
const SAFE_LINK = /^(https?:|mailto:)/i;
const safeLink = (url: string) => SAFE_LINK.test(url.trim());
const portableLink = (url: string) => safeLink(url) || APP_LINK.test(url);

export function createRenderer(): (text: string) => string {
  const md = new MarkdownIt({ html: false, linkify: false, breaks: false });
  md.validateLink = safeLink;
  const escape = md.utils.escapeHtml;
  md.renderer.rules.fence = (tokens, i) =>
    `<div class="message-code" data-copy><pre><code>${escape(tokens[i]!.content)}</code></pre></div>`;
  md.renderer.rules.code_block = md.renderer.rules.fence;

  // Extend the built-in link rule's destination policy, not its grammar.
  const rules = new MarkdownIt().inline.ruler;
  for (const name of ["link", "image", "autolink"]) {
    rules.enableOnly(name);
    const [rule] = rules.getRules("");
    md.inline.ruler.at(name, (state: StateInline, silent) => {
      const previous = md.validateLink;
      const start = state.pos;
      md.validateLink = name === "autolink" ? safeLink : portableLink;
      try {
        const matched = rule!(state, silent);
        // Consume a portable image as literal text so its label cannot become a link.
        const image = matched && !silent && name === "image" ? state.tokens.at(-1) : undefined;
        const src = image?.attrGet("src");
        if (image?.type === "image" && typeof src === "string" && APP_LINK.test(src)) {
          image.type = "text";
          image.tag = "";
          image.attrs = null;
          image.children = null;
          image.content = state.src.slice(start, state.pos);
        }
        return matched;
      } finally { md.validateLink = previous; }
    });
  }

  const spans = new WeakSet<Token>();
  md.renderer.rules.link_open = (tokens, i, options, _env, self) => {
    const token = tokens[i]!;
    if (spans.has(token)) return "<span>";
    const href = token.attrGet("href");
    if (typeof href === "string" && APP_LINK.test(href)) {
      // Inert placeholder for Conversation; nested autolinks are label text, not controls.
      for (const part of tokens.slice(i + 1)) {
        if (part.type === "link_close") {
          spans.add(part);
          if (part.level === token.level) break;
        } else if (part.type === "link_open") spans.add(part);
      }
      return `<span data-studio-app="${escape(href)}">`;
    }
    token.attrSet("target", "_blank");
    token.attrSet("rel", "noopener noreferrer");
    return self.renderToken(tokens, i, options);
  };
  md.renderer.rules.link_close = (tokens, i, options, _env, self) =>
    spans.has(tokens[i]!) ? "</span>" : self.renderToken(tokens, i, options);
  return (text) => md.render(text);
}

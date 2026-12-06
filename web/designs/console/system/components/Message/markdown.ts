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

const ALT_ONLY = Object.freeze({});

export function createRenderer(): (text: string) => string {
  const md = new MarkdownIt({ html: false, linkify: false, breaks: false });
  md.validateLink = (url) => destinationKind(url) !== "rejected";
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
    if (env !== ALT_ONLY && destinationKind(token.attrGet("src")) === "web") {
      return webImage(tokens, i, options, env, self);
    }
    // Keep inline formatting, but don't turn alt content into controls or fetches.
    return self.renderInline(token.children ?? [], options, ALT_ONLY);
  };
  return (text) => md.render(text);
}

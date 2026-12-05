// Markdown to HTML. `html: false` means model text can't inject markup, so no sanitizer is
// needed; links are limited to http, https, mailto and the Studio Apps fragment. Loaded on demand; until then the text
// is shown as it is.
import MarkdownIt from "markdown-it";

const SAFE_LINK = /^(https?:|mailto:)/i;
const APP_LINK = /^#\/apps\//;

export function createRenderer(): (text: string) => string {
  const md = new MarkdownIt({ html: false, linkify: false, breaks: false });
  md.validateLink = (url) => SAFE_LINK.test(url.trim()) || APP_LINK.test(url);
  const escape = md.utils.escapeHtml;
  md.renderer.rules.fence = (tokens, i) =>
    `<div class="message-code" data-copy><pre><code>${escape(tokens[i]!.content)}</code></pre></div>`;
  md.renderer.rules.code_block = md.renderer.rules.fence;
  md.renderer.rules.link_open = (tokens, i, options, _env, self) => {
    if (!APP_LINK.test(String(tokens[i]!.attrGet("href") ?? ""))) {
      tokens[i]!.attrSet("target", "_blank");
      tokens[i]!.attrSet("rel", "noopener noreferrer");
    }
    return self.renderToken(tokens, i, options);
  };
  return (text) => md.render(text);
}

// Markdown to HTML. `html: false` means model text can't inject markup, so no sanitizer is
// needed; links are limited to http, https and mailto. Loaded on demand; until then the text
// is shown as it is.
import MarkdownIt from "markdown-it";

const APP_LINK = /^#\/apps\//;
const SAFE_LINK = /^(https?:|mailto:)/i;

export function createRenderer(): (text: string) => string {
  const md = new MarkdownIt({ html: false, linkify: false, breaks: false });
  md.validateLink = (url) => SAFE_LINK.test(url.trim()) || APP_LINK.test(url);
  const escape = md.utils.escapeHtml;
  md.renderer.rules.fence = (tokens, i) =>
    `<div class="message-code" data-copy><pre><code>${escape(tokens[i]!.content)}</code></pre></div>`;
  md.renderer.rules.code_block = md.renderer.rules.fence;
  // Portable app syntax is an inert placeholder, never an anchor.
  md.core.ruler.after("inline", "studio_app_link", state => {
    for (const block of state.tokens) {
      let app = false;
      for (const token of block.children ?? []) {
        if (token.type === "link_open") {
          const destination = token.attrGet("href");
          app = typeof destination === "string" && APP_LINK.test(destination);
          if (app) {
            token.type = "studio_app_open";
            token.tag = "span";
            token.attrs = [["data-studio-app", String(destination)]];
          }
        } else if (token.type === "link_close" && app) {
          token.type = "studio_app_close";
          token.tag = "span";
          app = false;
        }
      }
    }
  });
  md.renderer.rules.link_open = (tokens, i, options, _env, self) => {
    tokens[i]!.attrSet("target", "_blank");
    tokens[i]!.attrSet("rel", "noopener noreferrer");
    return self.renderToken(tokens, i, options);
  };
  return (text) => md.render(text);
}

// Markdown to HTML. `html: false` means model text can't inject markup, so no sanitizer is
// needed; links are limited to http, https and mailto. Loaded on demand; until then the text
// is shown as it is.
import MarkdownIt from "markdown-it";

const APP_LINK = /^#\/apps\//;
const SAFE_LINK = /^(https?:|mailto:)/i;

export function createRenderer(): (text: string) => string {
  const md = new MarkdownIt({ html: false, linkify: false, breaks: false });
  md.validateLink = (url) => SAFE_LINK.test(url.trim());
  const escape = md.utils.escapeHtml;
  md.renderer.rules.fence = (tokens, i) =>
    `<div class="message-code" data-copy><pre><code>${escape(tokens[i]!.content)}</code></pre></div>`;
  md.renderer.rules.code_block = md.renderer.rules.fence;
  // Only explicit Markdown links admit portable destinations, never images or autolinks.
  md.inline.ruler.before("link", "studio_app_link", (state, silent) => {
    const start = state.pos;
    const end = state.posMax;
    if (state.linkLevel || state.src[start] !== "[") return false;
    if (state.src[start - 1] === "!") {
      let escape = start - 2;
      while (state.src[escape] === "\\") escape--;
      if ((start - 2 - escape) % 2 === 0) return false;
    }
    const labelEnd = md.helpers.parseLinkLabel(state, start, true);
    if (labelEnd < 0 || state.src[labelEnd + 1] !== "(") return false;
    const skipSpace = (from: number) => {
      while (from < end && /[ \t\n]/.test(state.src[from]!)) from++;
      return from;
    };
    const destination = md.helpers.parseLinkDestination(state.src, skipSpace(labelEnd + 2), end);
    if (!destination.ok) return false;
    const href = md.normalizeLink(destination.str);
    if (!APP_LINK.test(href)) return false;
    let close = skipSpace(destination.pos);
    if (close !== destination.pos && state.src[close] !== ")") {
      const title = md.helpers.parseLinkTitle(state.src, close, end);
      if (!title.ok) return false;
      close = skipSpace(title.pos);
    }
    if (close >= end || state.src[close] !== ")") return false;
    if (!silent) {
      state.push("studio_app_open", "span", 1).attrSet("data-studio-app", href);
      state.pos = start + 1;
      state.posMax = labelEnd;
      state.linkLevel++;
      const first = state.tokens.length;
      md.inline.tokenize(state);
      state.linkLevel--;
      // An autolink inside the label cannot become an interactive child of the button.
      for (let i = first; i < state.tokens.length; i++) {
        const token = state.tokens[i]!;
        if (token.type !== "link_open" && token.type !== "link_close") continue;
        token.type = token.nesting === 1 ? "studio_label_open" : "studio_label_close";
        token.tag = "span";
        token.attrs = null;
      }
      state.push("studio_app_close", "span", -1);
      state.posMax = end;
    }
    state.pos = close + 1;
    return true;
  });
  md.renderer.rules.link_open = (tokens, i, options, _env, self) => {
    tokens[i]!.attrSet("target", "_blank");
    tokens[i]!.attrSet("rel", "noopener noreferrer");
    return self.renderToken(tokens, i, options);
  };
  return (text) => md.render(text);
}

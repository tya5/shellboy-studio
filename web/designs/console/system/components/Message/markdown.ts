// Markdown to HTML. Model text cannot inject markup: html and linkify are off.
// Loaded on demand; until then the text is shown as it is.
import MarkdownIt, { type Token } from "markdown-it";

import { mediaByName } from "../MediaFrame/kind";
import { fileDestination } from "./file-destination";
import { keysOffer } from "./keys-offer";
import type { KeysOffer } from "../../../../../ui-core/src/kept-keys";
import { parsePortableAppLink } from "../../../../../ui-core/src/app-launch-route";

type DestinationKind = "web" | "mail" | "app" | "file" | "keys" | "rejected";

function destinationKind(url: unknown): DestinationKind {
  if (typeof url !== "string") return "rejected";
  const href = url.trim();
  if (/^https?:/i.test(href)) return "web";
  if (/^mailto:/i.test(href)) return "mail";
  if (/^shellboy-keys:/i.test(href)) return "keys";
  if (/^shellboy-app:/i.test(href)) return "app";
  return fileDestination(href) === undefined ? "rejected" : "file";
}

function hasImageDestination(token: Token): boolean {
  const src = token.attrGet("src");
  const kind = destinationKind(src);
  return kind === "file" || (kind === "web" && typeof src === "string" && /^https:\/\//i.test(src));
}

/** An image to draw: one of the web, or a file whose name says so. Any other file has a frame of its own. */
function drawsImage(token: Token): boolean {
  const src = token.attrGet("src");
  const path = typeof src === "string" && destinationKind(src) === "file" ? fileDestination(src) : undefined;
  return hasImageDestination(token) && (path === undefined || mediaByName(path).kind === "image");
}

const ALT_ONLY = Object.freeze({});
type Md = InstanceType<typeof MarkdownIt>;

/** An image the renderer admits: its token, plain alt text and destination (Studio issue 743). */
export type MarkdownImage = { alt: string; src: string; token: Token };
export const imageKey = (image: Pick<MarkdownImage, "alt" | "src">) => JSON.stringify([image.alt, image.src]);
function imageOf(md: Md, token: Token): MarkdownImage | undefined {
  const src = token.attrGet("src");
  return token.type === "image" && typeof src === "string" && hasImageDestination(token)
    ? { alt: md.renderer.renderInlineAsText(token.children ?? [], md.options, ALT_ONLY), src, token } : undefined;
}
let shared: Md | undefined;
const sharedMd = () => shared ??= configured();
/** The images of a text, in order, from one parse. */
export function markdownImages(text: string): MarkdownImage[] {
  const md = sharedMd();
  return md.parse(text, {}).flatMap((block: Token) => (block.children ?? []).flatMap((token: Token) => imageOf(md, token) ?? []));
}
/** One admitted image drawn alone (never as a grid thumbnail) by the same rules as in its text. */
export function renderImage(image: MarkdownImage, externalImages: boolean): string {
  const md = sharedMd();
  return md.renderer.renderInline([Object.assign(Object.create(image.token), { meta: { ...image.token.meta, grid: false } })], md.options, { externalImages });
}

/** `sample`: the first top-level paragraph that is one App link and nothing else is drawn as the caller's sample. */
export function createRenderer(): (text: string, externalImages?: boolean, takeOffer?: (offer: KeysOffer) => void, moved?: ReadonlySet<string>, sample?: boolean) => string {
  const md = configured();
  return (text, externalImages = true, takeOffer, moved, sample) => md.render(text, { externalImages, takeOffer, moved, sample });
}

function configured(): Md {
  const md = new MarkdownIt({ html: false, linkify: false, breaks: false });
  md.validateLink = (url) => destinationKind(url) !== "rejected";
  // A Windows drive path keeps its backslashes: they separate folders, they are not Markdown escapes
  // (`C:\dir\_x.png` names `_x.png`, Studio issue 623).
  const destination = md.helpers.parseLinkDestination;
  md.helpers.parseLinkDestination = (source, start, max) => {
    const result = destination(source, start, max);
    const raw = source.slice(start, result.pos);
    const written = raw.startsWith("<") ? raw.slice(1, -1) : raw;
    return result.ok && /^[a-z]:\\/i.test(written) ? { ...result, str: written } : result;
  };
  // Images shown elsewhere (`moved`, by `imageKey`) leave the text, and so does a paragraph they leave empty.
  md.core.ruler.push("moved_images", state => {
    const moved = state.env?.moved as ReadonlySet<string> | undefined;
    if (!moved?.size) return;
    const blank = (token: Token) => token.type === "softbreak" || token.type === "text" && !token.content.trim();
    const emptied = new Set<Token>();
    for (const block of state.tokens) {
      const children = block.children?.filter(token => { const image = imageOf(md, token); return !image || !moved.has(imageKey(image)); });
      if (!block.children || children!.length === block.children.length) continue;
      block.children = children!;
      if (children!.every(blank)) emptied.add(block);
    }
    state.tokens = state.tokens.filter((token, i, all) => !emptied.has(token)
      && !(token.type === "paragraph_open" && emptied.has(all[i + 1]!)) && !(token.type === "paragraph_close" && emptied.has(all[i - 1]!)));
  });
  // Project an eligible offer before replacing every other such link with text,
  // so neither image extraction nor the inline renderer can activate its contents.
  const labelText = (tokens: readonly Token[]): string => tokens.map(token => {
    if (token.type === "image") return labelText(token.children ?? []);
    if (token.type === "softbreak" || token.type === "hardbreak") return "\n";
    return token.type === "text" || token.type === "code_inline" ? token.content : "";
  }).join("");
  md.core.ruler.push("keys_destinations", state => {
    const { takeOffer } = state.env;
    if (typeof takeOffer === "function") {
      const offer = keysOffer(state.src, state.tokens);
      if (offer) { state.tokens.splice(-3); takeOffer(offer); }
    }
    for (const block of state.tokens) {
      const inline = block.children;
      if (!inline) continue;
      const result: Token[] = [];
      for (let i = 0; i < inline.length; i++) {
        const open = inline[i]!;
        if (open.type !== "link_open" || destinationKind(open.attrGet("href")) !== "keys") {
          result.push(open);
          continue;
        }
        const end = inline.findIndex((part, j) => j > i && part.type === "link_close" && part.level === open.level);
        const label = new state.Token("text", "", 0);
        label.content = labelText(inline.slice(i + 1, end));
        result.push(label);
        i = end;
      }
      block.children = result;
    }
  });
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
  // Consecutive image-only lines become one thumbnail grid; a lone image keeps its inline form, and any other file its own frame (Studio issue 769).
  md.core.ruler.push("image_grid", state => {
    const imageOnly = (inline: Token | undefined) => !!inline?.children?.length
      && inline.children.some(token => token.type === "image")
      && inline.children.every(token => token.type === "image" ? drawsImage(token)
        : token.type === "softbreak" || (token.type === "text" && !token.content.trim()));
    const tokens = state.tokens;
    const result: Token[] = [];
    for (let i = 0; i < tokens.length;) {
      const run: Token[] = [];
      let j = i;
      while (tokens[j]?.type === "paragraph_open" && !tokens[j]!.hidden && imageOnly(tokens[j + 1]) && tokens[j + 2]?.type === "paragraph_close"
        && (!run.length || tokens[j]!.level === tokens[i]!.level)) {
        run.push(...tokens[j + 1]!.children!.filter(token => token.type === "image"));
        j += 3;
      }
      if (run.length < 2) { result.push(...tokens.slice(i, Math.max(j, i + 1))); i = Math.max(j, i + 1); continue; }
      const open = new state.Token("image_grid_open", "div", 1);
      const inline = new state.Token("inline", "", 0);
      const close = new state.Token("image_grid_close", "div", -1);
      open.level = close.level = tokens[i]!.level;
      inline.level = open.level + 1;
      inline.children = run;
      for (const image of run) image.meta = { ...image.meta, grid: true };
      result.push(open, inline, close);
      i = j;
    }
    state.tokens = result;
  });
  md.renderer.rules.image_grid_open = () => `<div class="message-image-grid" data-studio-image-grid="">`;
  md.renderer.rules.image_grid_close = () => `</div>\n`;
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
      return `<span data-studio-local-image="${escape(src)}" data-alt="${escape(plain)}"${token.meta?.grid ? ` data-grid=""` : ""}${typeof title === "string" ? ` title="${escape(title)}"` : ""}>${alt()}</span>`;
    }
    const caption = () => token.meta?.grid ? `<span class="message-image-caption">${escape(self.renderInlineAsText(token.children ?? [], options, ALT_ONLY))}</span>` : "";
    const wrap = (html: string, thumb = false) => `<a href="${escape(src)}"${thumb ? ` class="message-image-thumb"` : ""} target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${html}${thumb ? caption() : ""}</a>`;
    if (env?.externalImages === false) return wrap(alt() || escape(src));
    token.attrSet("loading", "lazy");
    token.attrSet("referrerpolicy", "no-referrer");
    return wrap(webImage(tokens, i, options, env, self), !!token.meta?.grid);
  };
  // A question's sample (Studio issue 743): its first valid App link alone in a paragraph, decided by the text alone, so its box stands from the first frame.
  md.core.ruler.push("app_sample", state => {
    if (!state.env?.sample) return;
    const at = state.tokens.findIndex((token, i, all) => {
      const inline = all[i + 1]?.children, link = inline?.[0];
      return token.type === "paragraph_open" && token.level === 0 && link?.type === "link_open" && link.markup !== "autolink"
        && !!parsePortableAppLink(String(link.attrGet("href"))) && inline!.findIndex(part => part.type === "link_close" && part.level === link.level) === inline!.length - 1;
    });
    if (at >= 0) state.tokens[at]!.meta = state.tokens[at + 2]!.meta = { sample: state.tokens[at + 1]!.children![0]!.attrGet("href") };
  });
  for (const rule of ["paragraph_open", "paragraph_close"] as const) md.renderer.rules[rule] = (tokens, i, options, _env, self) =>
    tokens[i]!.meta?.sample ? rule === "paragraph_open" ? `<div data-studio-app-sample="${escape(String(tokens[i]!.meta.sample))}">` : "</div>\n" : self.renderToken(tokens, i, options);
  return md;
}

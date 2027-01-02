import type { GivenAnswer } from "../../../../../data/src/typed-answer";
import type { KeysOffer } from "../../../../../ui-core/src/kept-keys";
import { IconButton } from "../Button";
import { characterAssets } from "../../character-assets";
import { createContext, h, type ComponentChild, type ComponentChildren } from "preact";
import { memo } from "preact/compat";
import { useContext, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "../Icon";
import { MediaFrame, mediaByName, type Media } from "../MediaFrame";
import { RetainedImage, type ImageRead, type NativeImage } from "../RetainedImage";
import { ImageViewerHost, type ViewerImage } from "../ImageViewer";
import { CopyButton } from "../CopyButton";
import { isImeKeydown } from "../../../../../ui-core/src";
import { fileDestination } from "./file-destination";
import { createRenderer, renderImage, type MarkdownImage } from "./markdown";

type Create = typeof createRenderer;
type OfferAction = (offer: KeysOffer) => ComponentChildren;
export const MessageExternalImages = createContext(true);
/** In a choice's picture box (Studio issue 743) every failure shows its reason first, then the path; the choice shows the name. */
const MessageImageFill = createContext(false);
/** The text is still being written. */
const MessageLive = createContext(false);
const FilledFailure = ({ reason, path }: { reason: ComponentChildren; path: ComponentChildren }) => <span class="message-image-box">{reason}{path}</span>;

/** A block is where it starts in the message (its first line): appended text never moves it (Studio issue 749). */
export type MarkdownSpan = { start: number; text: string };
export function splitStableMarkdown(text: string): { stable: MarkdownSpan[]; tail: MarkdownSpan } {
  const stable: MarkdownSpan[] = [];
  const lines = text.split("\n");
  let start = 0;
  let fence: string | undefined;
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i]!;
    const fenceMatch = line.match(/^\s*(```+|~~~+)/);
    if (fenceMatch) fence = fence === undefined ? fenceMatch[1] : (fence[0] === fenceMatch[1]![0] ? undefined : fence);
    if (fence || line.trim() !== "" || i === start || lines[i - 1]!.trim() === "") continue;
    const block = lines.slice(start, i).join("\n").trimEnd();
    const next = lines.slice(i + 1).find(value => value.trim() !== "");
    const unsafe = /^(?: {4}|\t|\s*(?:[-+*]\s|\d+[.)]\s)|\s*\[[^\]]+\]:)/m.test(block)
      || /\[[^\]]+\](?:\[[^\]]*\])?/.test(block)
      || (next !== undefined && /^(?: {4}|\t|\s*(?:[-+*]\s|\d+[.)]\s)|\s*\[[^\]]+\]:)/.test(next));
    if (block && !unsafe) { stable.push({ start, text: block }); start = i + 1; }
  }
  return { stable, tail: { start, text: lines.slice(start).join("\n") } };
}

type AppLinkRenderer = (destination: string, children: ComponentChildren) => ComponentChild;
export const MessageAppLinks = createContext<AppLinkRenderer | undefined>(undefined);
/** Draws a text's sample paragraph (its App link as `children`), where the caller shows one (Studio issue 743). */
export const MessageAppSample = createContext<AppLinkRenderer | undefined>(undefined);
export const MessageFileLinks = createContext<{
  render: AppLinkRenderer;
  image: (destination: string) => { key: string; href?: string; read?: ImageRead; fallback: ComponentChildren } | undefined;
  /** A file in its frame: Conversation finds it, draws its picture through `picture` and gives the foot its actions. */
  frame: (destination: string, file: { media: Media; name: string; live: boolean; picture: (props: NativeImage, href: string | undefined) => ComponentChild }) => ComponentChild;
  unavailable: string;
  inertImageReason: string;
} | undefined>(undefined);

const escapes = (event: KeyboardEvent) => event.key === "Escape" && !event.defaultPrevented && !isImeKeydown(event);

export function MessageFileAction({ path, available, busy, activate, folder, noBase, error, onEscape, children }: {
  path?: string; available: boolean; busy: boolean; activate: (origin: HTMLElement) => void; noBase: string; onEscape?: () => void;
  folder?: { label: string; activate: (origin: HTMLElement) => void }; error?: string; children: ComponentChildren;
}) {
  return <>{path && available ? <span class="message-file-actions" onKeyDown={event => { if (onEscape && escapes(event)) onEscape(); }}>
    <button type="button" class="message-file-link" title={path} aria-busy={busy} onClick={event => activate(event.currentTarget)}>{children}</button>
    {folder && <IconButton glyph="artifact.reveal" label={folder.label} class="message-file-folder" compactIcon onClick={event => folder.activate(event.currentTarget)} />}
  </span> : <span title={path ?? noBase}>{children}</span>}
    {error ? <span role="alert" class="caption"> {error}</span> : null}</>;
}

type FileNoticeView = { status: string; path: string; label: string; dismiss: (ownsFocus: boolean) => void };
export function MessageFileNotice({ failure }: { failure?: FileNoticeView }) {
  const surface = useRef<HTMLDivElement>(null);
  return <div ref={surface} class={failure ? "message-file-toast" : undefined}
    onKeyDown={event => { if (failure && escapes(event)) failure.dismiss(!!surface.current?.contains(document.activeElement)); }}>
    <div role="status">{failure && <>{failure.status}<div dir="auto">{failure.path}</div></>}</div>
    {failure && <IconButton glyph="settings.close" label={failure.label} aria-keyshortcuts="Escape" compactIcon onClick={() => failure.dismiss(!!surface.current?.contains(document.activeElement))} />}
  </div>;
}

function FileMarkdownLink({ destination, children }: { destination: string; children: ComponentChildren }) {
  const links = useContext(MessageFileLinks);
  return <>{links ? links.render(destination, children) : children}</>;
}

/** The local path an area note names: the destination as the message wrote it. */
const notePath = (destination: string) => fileDestination(destination)?.replace(/^(?:\.\/)+/, "");

function LocalMarkdownImage({ destination, alt, title, grid, children }: { destination: string; alt: string; title?: string; grid?: boolean; children: ComponentChildren }) {
  const links = useContext(MessageFileLinks);
  const fill = useContext(MessageImageFill);
  const live = useContext(MessageLive);
  const path = fileDestination(destination) ?? destination;
  const link = (props: NativeImage, href: string | undefined, caption?: ComponentChildren) =>
    <a href={href} class={grid ? "message-image-thumb" : undefined} data-image-path={notePath(destination)} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
      <img {...props} alt={alt} title={title} loading="lazy" referrerPolicy="no-referrer" />
      {caption}
    </a>;
  if (!grid && !fill) {
    const media = mediaByName(path), name = alt || (path.split(/[\\/]/).filter(Boolean).at(-1) ?? path);
    return <>{links ? links.frame(destination, { media, name, live, picture: link }) : <MediaFrame media={media} name={name} path={path} />}</>;
  }
  const target = links?.image(destination);
  if (!target) return fill ? <FilledFailure reason={links?.inertImageReason} path={<code>{path}</code>} /> : <span>{children} <code>{path}</code>{links && <> — {links.inertImageReason}</>}</span>;
  return <RetainedImage key={target.key} read={target.read} pending={fill ? <span class="message-image-box">{children} <code>{path}</code></span> : <>{children} <code>{path}</code></>}
    unavailable={fill ? <FilledFailure reason={links?.unavailable} path={target.fallback} /> : <span>{links?.unavailable} {target.fallback}</span>}
    image={props => link(props, target.href, grid && alt ? <span class="message-image-caption">{alt}</span> : null)} />;
}

/** An inline web image: on a load error the native broken-image glyph and link-coloured alt text are replaced by the same box with the shared muted alt text. */
function WebMarkdownImage(props: Record<string, string>) {
  const [failed, fail] = useState(false);
  const [fill, links] = [useContext(MessageImageFill), useContext(MessageFileLinks)];
  if (failed) return fill ? <FilledFailure reason={links?.unavailable} path={<code>{props.src}</code>} /> : <span class="message-image-box">{props.alt}</span>;
  return <img {...props} onError={() => fail(true)} />;
}

/** A plain primary click on an image link opens the shared viewer over every linked image of this Markdown. */
function openMarkdownImage(event: MouseEvent, open: (images: readonly ViewerImage[], index: number, opener: HTMLElement) => void) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const container = event.currentTarget as HTMLElement;
  const link = event.target instanceof Element ? event.target.closest("a") : null;
  if (!link || !container.contains(link)) return;
  const links = [...container.querySelectorAll<HTMLAnchorElement>("a[href]")].filter(anchor => anchor.querySelector(":scope > img[src]"));
  const index = links.indexOf(link);
  if (index < 0) return;
  event.preventDefault();
  open(links.map(anchor => {
    const image = anchor.querySelector<HTMLImageElement>(":scope > img")!;
    return { src: image.getAttribute("src")!, alt: image.alt, ...(anchor.dataset.imagePath ? { path: anchor.dataset.imagePath } : {}) };
  }), index, link);
}

function htmlNodes(html: string, copyLabel: string, copiedLabel: string, copyFailedLabel: string | undefined, appLink?: AppLinkRenderer, sample?: AppLinkRenderer): ComponentChildren {
  const template = document.createElement("template");
  template.innerHTML = html;
  const convert = (node: Node): ComponentChild => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
    if (!(node instanceof Element)) return "";
    const props: Record<string, string> = {};
    for (const attribute of [...node.attributes]) props[attribute.name === "class" ? "className" : attribute.name] = attribute.value;
    const children = [...node.childNodes].map(convert);
    if (node.tagName === "SPAN" && props["data-studio-file"]) return <FileMarkdownLink destination={props["data-studio-file"]}>{children}</FileMarkdownLink>;
    if (node.tagName === "SPAN" && props["data-studio-app"]) return appLink?.(props["data-studio-app"], children) ?? children;
    if (node.tagName === "DIV" && props["data-studio-app-sample"] && sample) return sample(props["data-studio-app-sample"], children);
    if (node.tagName === "SPAN" && props["data-studio-local-image"]) return <LocalMarkdownImage
      destination={props["data-studio-local-image"]} alt={props["data-alt"] ?? ""} title={props.title} grid={"data-grid" in props}>{children}</LocalMarkdownImage>;
    if (node.tagName === "IMG" && node.parentElement?.tagName === "A" && !node.parentElement.classList.contains("message-image-thumb")) return <WebMarkdownImage {...props} />;
    if (node.matches("div.message-code[data-copy]")) {
      const code = node.querySelector("pre > code");
      if (code) children.unshift(<span class="message-code-copy"><CopyButton text={code.textContent ?? ""} label={copyLabel} copiedLabel={copiedLabel} failedLabel={copyFailedLabel} /></span>);
    }
    return h(node.tagName.toLowerCase() as "div", props, children);
  };
  return [...template.content.childNodes].map(convert);
}

export const MarkdownBlock = memo(function MarkdownBlock({ text, copyLabel, copiedLabel, copyFailedLabel, create, offerAction, moved }: { text: string; copyLabel: string; copiedLabel: string; copyFailedLabel?: string; create: Create; offerAction?: OfferAction; moved?: ReadonlySet<string> | undefined }) {
  const [appLink, sample] = [useContext(MessageAppLinks), useContext(MessageAppSample)];
  const externalImages = useContext(MessageExternalImages);
  const rendered = useMemo(() => {
    let offer: KeysOffer | undefined;
    const html = create()(text, externalImages, offerAction ? value => { offer = value; } : undefined, moved, !!sample);
    return { children: htmlNodes(html, copyLabel, copiedLabel, copyFailedLabel, appLink, sample), offer };
  }, [create, copyLabel, copiedLabel, copyFailedLabel, text, appLink, sample, externalImages, !!offerAction, moved]);
  return <>{rendered.children}{rendered.offer && offerAction ? <div class="message-keys-offer">{offerAction(rendered.offer)}</div> : null}</>;
});

/** `moved` names images (`imageKey`) the caller shows elsewhere; they are left out of the text. */
export function Markdown({ text, copyLabel, copiedLabel, copyFailedLabel, live = false, renderer, offerAction, moved }: { offerAction?: OfferAction; text: string; copyLabel: string; copiedLabel: string; copyFailedLabel?: string; live?: boolean; renderer?: Create; moved?: ReadonlySet<string> | undefined }) {
  // One rendering of a message body (Studio 579): the renderer is part of this module, so the first
  // committed frame is final. A lazily loaded renderer made every row reflow once after load.
  const create = renderer ?? createRenderer;
  const blocks = useMemo(() => live ? splitStableMarkdown(text) : { stable: [], tail: { start: 0, text } }, [live, text]);
  const viewer = useContext(ImageViewerHost);
  // Keyed by place, never by text: a growing block, and what a person holds in it (a press, focus, a selection), stays.
  return <div class="message-markdown" data-reading-body="" onClick={viewer ? event => openMarkdownImage(event, viewer) : undefined}><MessageLive.Provider value={live}>{[...blocks.stable, blocks.tail].map(block => block.text ? <MarkdownBlock key={`markdown:${block.start}`} text={block.text} offerAction={!live && block === blocks.tail ? offerAction : undefined} copyLabel={copyLabel} copiedLabel={copiedLabel} copyFailedLabel={copyFailedLabel} create={create} moved={moved} /> : null)}</MessageLive.Provider></div>;
}

/** One image of a Markdown text filling its caller's box (a choice's picture), drawn and opened as in the text. */
export function MarkdownImageBox({ image }: { image: MarkdownImage }) {
  const viewer = useContext(ImageViewerHost);
  const externalImages = useContext(MessageExternalImages);
  const nodes = useMemo(() => htmlNodes(renderImage(image, externalImages), "", "", undefined), [image, externalImages]);
  return <div class="message-markdown" data-fill="" onClick={viewer ? event => openMarkdownImage(event, viewer) : undefined}><MessageImageFill.Provider value>{nodes}</MessageImageFill.Provider></div>;
}

export function Message({ answer, bot, who, at, text, copyLabel, copiedLabel, copyFailedLabel, live = false, actions, copyMessage, reserveActionLane, notice, offerAction, children }: { answer?: GivenAnswer; offerAction?: OfferAction; reserveActionLane?: boolean; notice?: ComponentChildren; actions?: ComponentChildren; copyMessage?: string; bot: boolean; who: string | {readonly label:string;readonly href:string;readonly sourceId:string;readonly role:string;readonly fallbackId?:string}; at?: string | undefined; text: string; copyLabel: string; copiedLabel: string; copyFailedLabel?: string; live?: boolean; children?: ComponentChildren }) {
  return (
    <div class="msg">
      <div class={bot ? "av message-bot" : "av"}>
        {bot ? <img class="character-avatar" src={characterAssets.neutral} alt="" /> : <Icon role="message.user" />}
      </div>
      <div>
        <div class="message-sender">
          {typeof who === "string" ? who : <a href={who.href} title={who.sourceId} aria-label={`${who.role}: ${who.label} (${who.sourceId})`}>{who.label}{who.fallbackId ? <> <code class="sender-id">{who.fallbackId}</code></> : null}</a>}
          {at ? <small class="mono">{at}</small> : null}
        </div>
        {answer === undefined ? <Markdown text={text} copyLabel={copyLabel} copiedLabel={copiedLabel} copyFailedLabel={copyFailedLabel} live={live} offerAction={offerAction} />
          : typeof answer === "string" ? <div class="message-markdown"><p>{answer}</p></div> : <div class="message-markdown"><dl class="message-answer">{answer.map(field => <div key={field.key}>
            <dt>{field.label}</dt>{field.values.map(value => <dd key={value}>{value}</dd>)}
          </div>)}</dl></div>}
        {notice ? <div class="message-notice">{notice}</div> : null}
        {children}
        {(copyMessage && text) || actions ? <div class="msg-acts">
          {copyMessage && text ? <span class="message-copy"><CopyButton text={text} label={copyMessage} copiedLabel={copiedLabel} failedLabel={copyFailedLabel} /></span> : null}
          {actions}
        </div> : reserveActionLane ? <div class="msg-acts" aria-hidden="true" /> : null}
      </div>
    </div>
  );
}

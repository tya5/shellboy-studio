import { isImeKeydown } from "../../../../../ui-core/src";
import { IconButton } from "../Button";
import type { MenuEntry } from "../Menu";
import { useRowMenu } from "../useRowMenu";
import { characterAssets } from "../../character-assets";
import { createContext, h, type ComponentChild, type ComponentChildren } from "preact";
import { memo } from "preact/compat";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "../Icon";
import { RetainedImage, type ImageRead } from "../RetainedImage";
import { CopyButton } from "../CopyButton";
import { fileDestination } from "./file-destination";

type Create = () => (text: string, externalImages?: boolean) => string;
export const MessageExternalImages = createContext(true);
let loaded: Create | undefined;
let loading: Promise<Create> | undefined;
const loadRenderer = (): Promise<Create> => (loading ??= import("./markdown").then((m) => (loaded = m.createRenderer)));

export function splitStableMarkdown(text: string): { stable: string[]; tail: string } {
  const stable: string[] = [];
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
    if (block && !unsafe) { stable.push(block); start = i + 1; }
  }
  return { stable, tail: lines.slice(start).join("\n") };
}

type AppLinkRenderer = (destination: string, children: ComponentChildren) => ComponentChild;
export const MessageAppLinks = createContext<AppLinkRenderer | undefined>(undefined);
export const MessageFileLinks = createContext<{
  render: AppLinkRenderer;
  image: (destination: string) => { key: string; href?: string; read?: ImageRead; fallback: ComponentChildren } | undefined;
  unavailable: string;
  inertImageReason: string;
} | undefined>(undefined);

export function MessageFileAction({ path, available, busy, activate, folder, noBase, error, children }: {
  path?: string; available: boolean; busy: boolean; activate: (origin: HTMLElement) => void; noBase: string;
  folder?: { label: string; activate: (origin: HTMLElement) => void }; error?: string; children: ComponentChildren;
}) {
  return <>{path && available ? <span class="message-file-actions">
    <button type="button" class="message-file-link" title={path} aria-busy={busy} onClick={event => activate(event.currentTarget)}>{children}</button>
    {folder && <IconButton glyph="artifact.reveal" label={folder.label} class="message-file-folder" compactIcon onClick={event => folder.activate(event.currentTarget)} />}
  </span> : <span title={path ?? noBase}>{children}</span>}
    {error ? <span role="alert" class="caption"> {error}</span> : null}</>;
}

type FileNoticeView = { status: string; path: string; label: string; dismiss: (ownsFocus: boolean) => void };
export function MessageFileNotice({ failure }: { failure?: FileNoticeView }) {
  const surface = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!failure) return;
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || isImeKeydown(event) || document.querySelector(":modal")) return;
      failure.dismiss(!!surface.current?.contains(document.activeElement));
    };
    window.addEventListener("keydown", dismissOnEscape);
    return () => window.removeEventListener("keydown", dismissOnEscape);
  }, [failure]);
  return <div ref={surface} class={failure ? "message-file-toast" : undefined}>
    <div role="status">{failure && <>{failure.status}<div dir="auto">{failure.path}</div></>}</div>
    {failure && <IconButton glyph="settings.close" label={failure.label} aria-keyshortcuts="Escape" compactIcon onClick={() => failure.dismiss(!!surface.current?.contains(document.activeElement))} />}
  </div>;
}

function FileMarkdownLink({ destination, children }: { destination: string; children: ComponentChildren }) {
  const links = useContext(MessageFileLinks);
  return <>{links ? links.render(destination, children) : children}</>;
}

function LocalMarkdownImage({ destination, alt, title, children }: { destination: string; alt: string; title?: string; children: ComponentChildren }) {
  const links = useContext(MessageFileLinks);
  const target = links?.image(destination);
  if (!target) return <span>{children} <code>{fileDestination(destination)}</code>{links && <> — {links.inertImageReason}</>}</span>;
  return <RetainedImage key={target.key} read={target.read} pending={<>{children} <code>{fileDestination(destination)}</code></>}
    unavailable={<span>{links?.unavailable} {target.fallback}</span>}
    image={props => <a href={target.href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
      <img {...props} alt={alt} title={title} loading="lazy" referrerPolicy="no-referrer" />
    </a>} />;
}

function htmlNodes(html: string, copyLabel: string, copiedLabel: string, copyFailedLabel: string | undefined, appLink?: AppLinkRenderer): ComponentChildren {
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
    if (node.tagName === "SPAN" && props["data-studio-local-image"]) return <LocalMarkdownImage
      destination={props["data-studio-local-image"]} alt={props["data-alt"] ?? ""} title={props.title}>{children}</LocalMarkdownImage>;
    if (node.matches("div.message-code[data-copy]")) {
      const code = node.querySelector("pre > code");
      if (code) children.unshift(<span class="message-code-copy"><CopyButton text={code.textContent ?? ""} label={copyLabel} copiedLabel={copiedLabel} failedLabel={copyFailedLabel} /></span>);
    }
    return h(node.tagName.toLowerCase() as "div", props, children);
  };
  return [...template.content.childNodes].map(convert);
}

export const MarkdownBlock = memo(function MarkdownBlock({ text, copyLabel, copiedLabel, copyFailedLabel, create }: { text: string; copyLabel: string; copiedLabel: string; copyFailedLabel?: string; create: Create }) {
  const appLink = useContext(MessageAppLinks);
  const externalImages = useContext(MessageExternalImages);
  const children = useMemo(() => htmlNodes(create()(text, externalImages), copyLabel, copiedLabel, copyFailedLabel, appLink), [create, copyLabel, copiedLabel, copyFailedLabel, text, appLink, externalImages]);
  return <>{children}</>;
});

export function Markdown({ text, copyLabel, copiedLabel, copyFailedLabel, live = false, renderer }: { text: string; copyLabel: string; copiedLabel: string; copyFailedLabel?: string; live?: boolean; renderer?: Create }) {
  const [create, setCreate] = useState<Create | undefined>(() => renderer ?? loaded);
  useEffect(() => {
    if (!create) void loadRenderer().then((c) => setCreate(() => c));
  }, [create]);
  const blocks = useMemo(() => live ? splitStableMarkdown(text) : { stable: [], tail: text }, [live, text]);
  if (!create) return <div class="message-markdown message-plain">{text}</div>;
  const occurrences = new Map<string, number>();
  const keyed = (block: string) => { const occurrence = occurrences.get(block) ?? 0; occurrences.set(block, occurrence + 1); return `markdown:${block}:${occurrence}`; };
  return <div class="message-markdown" data-reading-body="">{blocks.stable.map(block => <MarkdownBlock key={keyed(block)} text={block} copyLabel={copyLabel} copiedLabel={copiedLabel} copyFailedLabel={copyFailedLabel} create={create} />)}{blocks.tail ? <MarkdownBlock key={keyed(blocks.tail)} text={blocks.tail} copyLabel={copyLabel} copiedLabel={copiedLabel} copyFailedLabel={copyFailedLabel} create={create} /> : null}</div>;
}

type MessageActionMenu = { label: string; entries: MenuEntry[] };

function MessageMenuSlot({ actions }: { actions: MessageActionMenu }) {
  const menu = useRowMenu(actions);
  return <span class="message-action-menu">{menu.trigger}{menu.menu}</span>;
}

export function Message({ bot, who, at, text, copyLabel, copiedLabel, copyFailedLabel, live = false, actions, actionMenu, copyMessage, children }: { actions?: ComponentChildren; actionMenu?: MessageActionMenu; copyMessage?: string; bot: boolean; who: string | {readonly label:string;readonly href:string;readonly sourceId:string;readonly role:string;readonly fallbackId?:string}; at?: string | undefined; text: string; copyLabel: string; copiedLabel: string; copyFailedLabel?: string; live?: boolean; children?: ComponentChildren }) {
  return (
    <div class="msg" data-row-menu-owner={actionMenu ? "" : undefined}>
      <div class={bot ? "av message-bot" : "av"}>
        {bot ? <img class="character-avatar" src={characterAssets.neutral} alt="" /> : <Icon role="message.user" />}
      </div>
      <div>
        <div class="message-sender">
          {typeof who === "string" ? who : <a href={who.href} title={who.sourceId} aria-label={`${who.role}: ${who.label} (${who.sourceId})`}>{who.label}{who.fallbackId ? <> <code class="sender-id">{who.fallbackId}</code></> : null}</a>}
          {at ? <small class="mono">{at}</small> : null}
          {actionMenu ? <MessageMenuSlot actions={actionMenu} /> : null}
        </div>
        <Markdown text={text} copyLabel={copyLabel} copiedLabel={copiedLabel} copyFailedLabel={copyFailedLabel} live={live} />
        {children}
        {(copyMessage && text) || actions ? <div class="msg-acts">
          {copyMessage && text ? <span class="message-copy"><CopyButton text={text} label={copyMessage} copiedLabel={copiedLabel} failedLabel={copyFailedLabel} /></span> : null}
          {actions}
        </div> : null}
      </div>
    </div>
  );
}

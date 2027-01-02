import type { ComponentChildren } from "preact";
import { useContext } from "preact/hooks";
import { ConnectionStatus, control as controlOf, type Block } from "../../connection-status";
import { IconButton } from "../Button";
import { Icon } from "../Icon";
import type { Media } from "./kind";

export type { Media } from "./kind";
export { mediaByName, mediaByType } from "./kind";

/** An action of the foot. `block` says why it waits; the button keeps its place. */
export type FrameAction = { readonly label: string; readonly block?: Block | undefined; readonly run: () => void };

/** The name's head gives way; its last letters and the extension stay whole. */
function FrameName({ name, path }: { name: string; path: string }) {
  const suffix = /\.[a-z0-9]{1,5}$/i.exec(name)?.[0] ?? "";
  const letters = Array.from(name.slice(0, name.length - suffix.length));
  const cut = Math.max(0, letters.length - 3);
  return <span class="media-name" title={path}><span>{letters.slice(0, cut).join("")}</span><span>{letters.slice(cut).join("")}{suffix}</span></span>;
}

/**
 * The one look of a file wherever Studio shows one (Studio issue 769). The kind alone decides the height; `children`
 * is the picture or the player, and every state of it (none yet, lost, gone) keeps the same box. `words` are a failure, said in the foot.
 */
export function MediaFrame({ media, name, path, words, done, download, reveal, children }: {
  media: Media; name: string; path: string; words?: string | undefined; done?: string | undefined;
  download?: FrameAction | undefined; reveal?: FrameAction | undefined; children?: ComponentChildren;
}) {
  const status = useContext(ConnectionStatus);
  return <span class="media-frame" data-media={media.kind}>
    {media.kind === "other" ? null : <span class={media.kind === "audio" ? "media-bar" : "media-body"}>{children}</span>}
    <span class="media-foot">
      {media.kind !== "other" ? null : <Icon role={media.icon} size="small" />}
      <FrameName name={name} path={path} />
      {words ? <span role="alert" class="media-words">{words}</span> : null}
      {reveal ? <span role="status" class="media-done">{done}</span> : null}
      {download || reveal ? <span class="media-actions">
        {download ? <IconButton glyph="artifact.download" label={download.label} {...controlOf(download.block, status)} onClick={download.run} /> : null}
        {reveal ? <IconButton glyph="artifact.reveal" label={reveal.label} {...controlOf(reveal.block, status)} onClick={reveal.run} /> : null}
      </span> : null}
    </span>
  </span>;
}

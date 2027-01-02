import type { ComponentChildren } from "preact";
import { useContext, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ShownFileUrl } from "../../../data/src";
import type { AppModel } from "../../../ui-core/src";
import type { MessageKey } from "../../../ui-core/src/i18n";
import { MediaFrame, type Media } from "../system/components/MediaFrame";
import { RetainedImage, type ImageRead, type NativeImage } from "../system/components/RetainedImage";
import { MountedConversation } from "./conversation-host";
import { FilePlayer } from "./FilePlayer";
import { fileBlock, fileRefusal, saveFile, useFileAttempts, type FileAct, type Said } from "./file-actions";

export type FrameModel = Pick<AppModel, "t" | "connection"> & { data: Pick<AppModel["data"], "shownFiles" | "revealPlatform"> };

/** A file the page can reach: its address now (none while the connection is lost) and how it is shown in the file manager. */
export type FrameFile = { readonly url: ShownFileUrl | undefined; readonly read?: ImageRead | undefined; readonly reveal: FileAct; readonly download?: { said: Said; run(): void } | undefined };

/**
 * The media frame bound to one file, in a conversation and on the artifact page (Studio issue 769). Callers key it by
 * the file, and `place` is that key: the open Thread keeps a paused place by it. Without `file` the frame stands with its
 * name and `words`. What fails is asked for once: a file that is gone reads differently from one the browser cannot show.
 * `live`: the answer is still being written; a film or a sound gets its player with the saved one.
 */
export function FileFrame({ model, media, name, path, place, live, file, words, picture }: {
  model: FrameModel; media: Media; name: string; path: string; place: string; live?: boolean | undefined; file: FrameFile | undefined; words?: MessageKey | undefined;
  picture: (props: NativeImage) => ComponentChildren;
}) {
  const t = model.t.value;
  const attempts = useFileAttempts(model);
  const [broken, setBroken] = useState<MessageKey>();
  const asking = useRef<AbortController>();
  // What an older address says is not said of this one.
  useLayoutEffect(() => () => asking.current?.abort(), [file?.read?.url, file?.read?.generation]);
  const url = file?.url;
  const address = useRef(url);
  address.current = url;
  const ask = () => {
    if (!url) return;
    asking.current?.abort();
    const { signal } = asking.current = new AbortController();
    // Out of reach of the bridge nothing is known about the file; the next connection reads it again.
    void model.data.shownFiles.refusal(url, signal).then(reason => {
      if (!signal.aborted) setBroken(fileRefusal(reason) ?? (media.kind === "image" ? "convo.imageUnavailable" : "fileLink.unplayable"));
    }, () => {});
  };
  const places = useContext(MountedConversation)?.mediaPlaces;
  const shown = () => { asking.current?.abort(); setBroken(undefined); };
  const platform = model.data.revealPlatform.value;
  const [pressed, press] = useState<"save" | "reveal">("save");
  // The newest press speaks, whichever of the two it was.
  const run = (key: typeof pressed, act: FileAct, done?: MessageKey) => { press(key); attempts.run(key, act, done); };
  const save = file?.download ?? { said: attempts.said("save"), run: () => attempts.run("save", saveFile(model, () => address.current)) };
  const { failed: refused, done } = pressed === "save" ? save.said : attempts.said("reveal");
  const failed = refused ?? broken ?? words;
  return <MediaFrame media={media} name={name} path={path} words={failed && t(failed)} done={done && t(done)}
    download={file && { label: t("artifact.download"), block: fileBlock(model, save.said.running), run: () => { if (url) { press("save"); save.run(); } } }}
    reveal={file && platform && { label: t(`artifact.reveal.${platform}`), block: fileBlock(model, attempts.said("reveal").running), run: () => run("reveal", file.reveal, "artifact.reveal.revealed") }}>
    {media.kind === "image" && file ? <RetainedImage read={file.read} unavailable={null}
      image={props => picture({ ...props,
        onLoad: () => { shown(); props.onLoad?.(); },
        onError: () => { ask(); props.onError?.(); } })} />
      : (media.kind === "video" || media.kind === "audio") && file && !live ? <FilePlayer kind={media.kind} label={name} read={file.read}
        place={place} places={places} onReady={shown} onFail={ask} /> : null}
  </MediaFrame>;
}

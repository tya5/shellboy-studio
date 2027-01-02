import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ShownFileUrl } from "../../../data/src";
import type { AppModel } from "../../../ui-core/src";
import type { MessageKey } from "../../../ui-core/src/i18n";
import { MediaFrame, type Media } from "../system/components/MediaFrame";
import { RetainedImage, type ImageRead, type NativeImage } from "../system/components/RetainedImage";
import { fileBlock, fileRefusal, saveFile, useFileAttempts, type FileAct } from "./file-actions";

export type FrameModel = Pick<AppModel, "t" | "connection"> & { data: Pick<AppModel["data"], "shownFiles" | "revealPlatform"> };

/** A file the page can reach: its address now (none while the connection is lost) and how it is shown in the file manager. */
export type FrameFile = { readonly url: ShownFileUrl | undefined; readonly read?: ImageRead | undefined; readonly reveal: FileAct };

/**
 * The media frame bound to one file, in a conversation and on the artifact page (Studio issue 769). Callers key it by
 * the file. Without `file` the frame stands with its name and `words`. A picture that fails is asked for once: a file that
 * is gone reads differently from one the browser cannot draw.
 */
export function FileFrame({ model, media, name, path, file, words, picture }: {
  model: FrameModel; media: Media; name: string; path: string; file: FrameFile | undefined; words?: MessageKey | undefined;
  picture: (props: NativeImage) => ComponentChildren;
}) {
  const t = model.t.value;
  const attempts = useFileAttempts(model);
  const [broken, setBroken] = useState<MessageKey>();
  const asking = useRef<AbortController>();
  // What an older address says is not said of this one.
  useLayoutEffect(() => () => asking.current?.abort(), [file?.read?.url, file?.read?.generation]);
  const url = file?.url;
  const ask = () => {
    if (!url) return;
    asking.current?.abort();
    const { signal } = asking.current = new AbortController();
    // Out of reach of the bridge nothing is known about the file; the next connection reads it again.
    void model.data.shownFiles.refusal(url, signal).then(reason => {
      if (!signal.aborted) setBroken(fileRefusal(reason) ?? "convo.imageUnavailable");
    }, () => {});
  };
  const platform = model.data.revealPlatform.value;
  const [pressed, press] = useState<"save" | "reveal">("save");
  // The newest press speaks, whichever of the two it was.
  const run = (key: typeof pressed, act: FileAct, done?: MessageKey) => { press(key); attempts.run(key, act, done); };
  const { failed: refused, done } = attempts.said(pressed);
  const failed = refused ?? broken ?? words;
  return <MediaFrame media={media} name={name} path={path} words={failed && t(failed)} done={done && t(done)}
    download={file && { label: t("artifact.download"), block: fileBlock(model, attempts.said("save").running), run: () => { if (url) run("save", saveFile(model, url)); } }}
    reveal={file && platform && { label: t(`artifact.reveal.${platform}`), block: fileBlock(model, attempts.said("reveal").running), run: () => run("reveal", file.reveal, "artifact.reveal.revealed") }}>
    {media.kind === "image" && file ? <RetainedImage read={file.read} unavailable={null}
      image={props => picture({ ...props,
        onLoad: () => { asking.current?.abort(); setBroken(undefined); props.onLoad?.(); },
        onError: () => { ask(); props.onError?.(); } })} /> : null}
  </MediaFrame>;
}

import type { ComponentChildren } from "preact";
import { useCallback, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AppModel } from "../../../ui-core/src";
import { isShownFile } from "../../../data/src";
import { fileBlock, saveFile, useFileAttempts } from "./file-actions";
import { draftControls } from "../../../ui-core/src/page-drafts";
import { ImageViewer, ImageViewerHost, type AreaNote, type ViewerImage } from "../system/components/ImageViewer";

type ViewerModel = Pick<AppModel, "t" | "connection" | "pageDrafts"> & { data: Pick<AppModel["data"], "canAttach" | "shownFiles"> };

type ViewerBinding = Pick<NonNullable<AppModel["binding"]["value"]>, "threadId" | "capture">;

/** The Conversation's one image viewer, mounted only while open. Area notes go to this Thread's Composer draft. */
export function ConversationImageViewer({ model, binding, children }: { model: ViewerModel; binding?: ViewerBinding; children: ComponentChildren }) {
  const [view, setView] = useState<{ images: readonly ViewerImage[]; index: number; binding?: ViewerBinding; token: symbol; opener: HTMLElement }>();
  const token = useRef<symbol>();
  const close = useCallback(() => { token.current = undefined; setView(undefined); }, []);
  useLayoutEffect(() => {
    if (view && view.binding !== binding) close();
    return () => { token.current = undefined; };
  }, [binding, close]);
  const open = useCallback((images: readonly ViewerImage[], index: number, from: HTMLElement) => {
    const opened = token.current = Symbol();
    setView({ images, index, binding, token: opened, opener: from });
  }, [binding]);
  const t = model.t.value;
  const attempts = useFileAttempts(view?.token);
  const download = ({ src }: ViewerImage) => {
    if (!isShownFile(src)) return undefined;
    const { running, failed } = attempts.said(src);
    return { label: t("artifact.download"), block: fileBlock(model, running), words: failed && t(failed), run: () => attempts.run(src, saveFile(model, () => src)) };
  };
  const origin = view?.binding;
  const target = origin && { thread: origin.threadId };
  const available = model.data.canAttach.value && model.connection.value === "connected";
  const beginAddNote = available && origin && target && view && draftControls(model.pageDrafts.get(target)).editable
    ? () => {
      const current = origin.capture(() => token.current === view.token && model.data.canAttach.peek()
        && model.connection.peek() === "connected");
      if (!current()) return;
      return ({ crop, line }: AreaNote) => current() && model.pageDrafts.addNote(target, crop, line);
    } : undefined;
  return <ImageViewerHost.Provider value={open}>
    {children}
    {view && view.binding === binding && view.token === token.current ? <ImageViewer t={t} images={view.images} index={view.index} beginAddNote={beginAddNote} download={download}
      onIndex={index => setView(current => current && { ...current, index })} onClose={close}
      getReturnFocusTarget={() => view.opener.isConnected ? view.opener : null}
      labels={{
        title: (n, total) => t("viewer.title", { n, total }), image: t("viewer.image"),
        previous: t("viewer.previous"), next: t("viewer.next"), zoomIn: t("viewer.zoomIn"), zoomOut: t("viewer.zoomOut"), fit: zoom => t("viewer.fit", { zoom }),
        markArea: t("viewer.markArea"), noteWhole: t("viewer.noteWhole"), noLocalFile: t("viewer.noLocalFile"), noteLabel: t("viewer.noteLabel"),
        addNote: t("viewer.addNote"), cancelNote: t("viewer.cancelNote"), pending: t("activity.actionPending"),
      }} /> : null}
  </ImageViewerHost.Provider>;
}

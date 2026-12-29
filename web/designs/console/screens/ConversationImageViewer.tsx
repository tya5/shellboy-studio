import type { ComponentChildren } from "preact";
import { useCallback, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AppModel } from "../../../ui-core/src";
import { draftControls } from "../../../ui-core/src/page-drafts";
import { ImageViewer, ImageViewerHost, type ViewerImage } from "../system/components/ImageViewer";

type ViewerModel = Pick<AppModel, "t" | "connection" | "pageDrafts"> & { data: Pick<AppModel["data"], "canAttach"> };

type ViewerBinding = Pick<NonNullable<AppModel["binding"]["value"]>, "threadId" | "capture">;

/** The Conversation's one image viewer, mounted only while open. Area notes go to this Thread's Composer draft. */
export function ConversationImageViewer({ model, binding, children }: { model: ViewerModel; binding?: ViewerBinding; children: ComponentChildren }) {
  const [view, setView] = useState<{ images: readonly ViewerImage[]; index: number; binding?: ViewerBinding; current: () => boolean }>();
  const opener = useRef<HTMLElement | null>(null);
  const token = useRef<symbol>();
  const close = () => { token.current = undefined; setView(undefined); };
  useLayoutEffect(() => () => { token.current = undefined; }, [binding]);
  const open = useCallback((images: readonly ViewerImage[], index: number, from: HTMLElement) => {
    const opened = token.current = Symbol();
    const current = binding?.capture(() => token.current === opened) ?? (() => token.current === opened);
    opener.current = from;
    setView({ images, index, binding, current });
  }, [binding]);
  const t = model.t.value;
  const target = view?.binding && { thread: view.binding.threadId };
  const available = model.data.canAttach.value && model.connection.value === "connected";
  const addNote = available && target && draftControls(model.pageDrafts.get(target)).editable
    ? ({ crop, line }: { crop: File; line: string }) => !!view?.current() && model.data.canAttach.peek()
      && model.connection.peek() === "connected" && model.pageDrafts.addNote(target, crop, line) : undefined;
  return <ImageViewerHost.Provider value={open}>
    {children}
    {view && view.binding === binding && view.current() ? <ImageViewer t={t} images={view.images} index={view.index} addNote={addNote}
      onIndex={index => setView(current => current && { ...current, index })} onClose={close}
      getReturnFocusTarget={() => opener.current?.isConnected ? opener.current : null}
      labels={{
        title: (n, total) => t("viewer.title", { n, total }), image: t("viewer.image"),
        previous: t("viewer.previous"), next: t("viewer.next"), zoomIn: t("viewer.zoomIn"), zoomOut: t("viewer.zoomOut"), fit: zoom => t("viewer.fit", { zoom }),
        markArea: t("viewer.markArea"), noteWhole: t("viewer.noteWhole"), noLocalFile: t("viewer.noLocalFile"), noteLabel: t("viewer.noteLabel"),
        addNote: t("viewer.addNote"), cancelNote: t("viewer.cancelNote"), pending: t("activity.actionPending"),
      }} /> : null}
  </ImageViewerHost.Provider>;
}

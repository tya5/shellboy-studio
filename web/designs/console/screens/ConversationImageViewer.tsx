import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { AppModel } from "../../../ui-core/src";
import { draftControls } from "../../../ui-core/src/page-drafts";
import { ImageViewer, ImageViewerHost, type ViewerImage } from "../system/components/ImageViewer";

type ViewerModel = Pick<AppModel, "t" | "connection" | "selectedId" | "composerTarget" | "pageDrafts"> & { data: Pick<AppModel["data"], "canAttach"> };

/** The Conversation's one image viewer, mounted only while open. Area notes go to this Thread's Composer draft. */
export function ConversationImageViewer({ model, children }: { model: ViewerModel; children: ComponentChildren }) {
  const [view, setView] = useState<{ images: readonly ViewerImage[]; index: number }>();
  const opener = useRef<HTMLElement | null>(null);
  const open = useCallback((images: readonly ViewerImage[], index: number, from: HTMLElement) => {
    opener.current = from;
    setView({ images, index });
  }, [model]);
  // Choosing another Thread ends the viewer; coming back never reopens it.
  useEffect(() => model.selectedId.subscribe(() => setView(undefined)), [model]);
  const t = model.t.value;
  const target = model.data.canAttach.value && model.connection.value === "connected" ? model.composerTarget() : undefined;
  const addNote = target && draftControls(model.pageDrafts.get(target)).editable
    ? ({ crop, line }: { crop: File; line: string }) => model.pageDrafts.addNote(target, crop, line) : undefined;
  return <ImageViewerHost.Provider value={open}>
    {children}
    {view ? <ImageViewer t={t} images={view.images} index={view.index} addNote={addNote}
      onIndex={index => setView(current => current && { ...current, index })} onClose={() => setView(undefined)}
      getReturnFocusTarget={() => opener.current?.isConnected ? opener.current : null}
      labels={{
        title: (n, total) => t("viewer.title", { n, total }), image: t("viewer.image"),
        previous: t("viewer.previous"), next: t("viewer.next"), zoomIn: t("viewer.zoomIn"), zoomOut: t("viewer.zoomOut"), fit: zoom => t("viewer.fit", { zoom }),
        markArea: t("viewer.markArea"), noteWhole: t("viewer.noteWhole"), noLocalFile: t("viewer.noLocalFile"), noteLabel: t("viewer.noteLabel"),
        addNote: t("viewer.addNote"), cancelNote: t("viewer.cancelNote"), pending: t("activity.actionPending"),
      }} /> : null}
  </ImageViewerHost.Provider>;
}

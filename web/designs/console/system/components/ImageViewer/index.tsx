import { useSignal } from "@preact/signals";
import { createContext, type ComponentChildren } from "preact";
import type { Translate } from "../../../../../ui-core/src/i18n";
import { useContext, useLayoutEffect, useRef, useState } from "preact/hooks";
import { isImeKeydown } from "../../../../../ui-core/src";
import { Button, IconButton } from "../Button";
import { MultilineField } from "../Field";
import { WorkSheet } from "../WorkSheet";
import { ConnectionStatus, control as controlOf, running, UNAVAILABLE } from "../../connection-status";
import type { FrameAction } from "../MediaFrame";

/** One image the viewer can show. `path` names a local file; only such images take area notes. */
export type ViewerImage = { src: string; alt: string; path?: string };
/** Area as whole percentages of the full image. */
export type NoteBounds = { x0: number; x1: number; y0: number; y1: number };
export type AreaNote = { path: string; bounds: NoteBounds; text: string; line: string; crop: File };
/** Fractions of the displayed image, 0 to 1. */
export type ImageBox = { x: number; y: number; w: number; h: number };
type Point = { x: number; y: number };

export const WHOLE_IMAGE: ImageBox = { x: 0, y: 0, w: 1, h: 1 };
const ZOOM_STEP = 0.25;
const ZOOM_MAX = 2;

const clamp = (value: number) => Math.max(0, Math.min(1, value));
export const boxBetween = (a: Point, b: Point): ImageBox =>
  ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
export const noteBounds = (box: ImageBox): NoteBounds => ({
  x0: Math.round(box.x * 100), x1: Math.round((box.x + box.w) * 100),
  y0: Math.round(box.y * 100), y1: Math.round((box.y + box.h) * 100),
});
/** A box is an area when it covers at least one whole percent in both directions. */
export const hasArea = (box: ImageBox) => { const b = noteBounds(box); return b.x1 > b.x0 && b.y1 > b.y0; };
export const areaNoteLine = (path: string, b: NoteBounds, text: string) =>
  `${path}, area x ${b.x0}-${b.x1}% y ${b.y0}-${b.y1}%: ${text}`;
export function cropName(path: string, b: NoteBounds) {
  const base = (path.split(/[\\/]/).filter(Boolean).at(-1) ?? "image").replace(/\.[^.]*$/, "") || "image";
  return `${base}-x${b.x0}-${b.x1}-y${b.y0}-${b.y1}.png`;
}

/** Crop the full-resolution image to the box as a PNG. The image must be same-origin. */
export async function cropImage(image: HTMLImageElement, box: ImageBox, name: string): Promise<File> {
  await image.decode?.().catch(() => undefined);
  const width = image.naturalWidth, height = image.naturalHeight;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(box.w * width));
  canvas.height = Math.max(1, Math.round(box.h * height));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is unavailable");
  context.drawImage(image, box.x * width, box.y * height, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("The crop could not be encoded");
  return new File([blob], name, { type: "image/png" });
}

/** Opens the one shared viewer; supplied by the screen that owns it. */
export const ImageViewerHost = createContext<((images: readonly ViewerImage[], index: number, opener: HTMLElement) => void) | undefined>(undefined);

/** Makes a displayed image open the viewer; the image inside stays the visible surface. */
export function ImageViewerOpener({ label, onOpen, children }: { label: string; onOpen: (opener: HTMLElement) => void; children: ComponentChildren }) {
  return <button type="button" class="image-viewer-open" aria-label={label} onClick={event => onOpen(event.currentTarget)}>{children}</button>;
}

export type ImageViewerLabels = {
  title: (n: number, total: number) => string; image: string; previous: string; next: string;
  zoomIn: string; zoomOut: string; fit: (zoom: number) => string; markArea: string; noteWhole: string; noLocalFile: string; noteLabel: string; addNote: string; cancelNote: string;
  /** The pending words while the note is added (Studio issue 624). */ pending: string;
};

type Drag = { pointer: number; anchor: Point };

export function ImageViewer({ t, images, index, onIndex, onClose, getReturnFocusTarget, labels, download, beginAddNote, crop = cropImage }: {
  images: readonly ViewerImage[]; index: number | undefined; onIndex: (index: number) => void; onClose: () => void;
  t: Translate; getReturnFocusTarget: () => HTMLElement | null; labels: ImageViewerLabels;
  /** Saves the shown image, where the bridge can give its file (Studio issue 769); `words` are its failure. */
  download?: (image: ViewerImage) => (FrameAction & { words?: string | undefined }) | undefined;
  /** Returns false when the note could not be added; the viewer then keeps it. */
  beginAddNote?: () => ((note: AreaNote) => boolean) | undefined;
  crop?: typeof cropImage;
}) {
  const open = index !== undefined && index >= 0 && index < images.length;
  const current = open ? index : 0;
  const image = open ? images[current] : undefined;
  const count = images.length;
  const [zoom, setZoom] = useState(1);
  const [marking, setMarking] = useState(false);
  const [box, setBox] = useState<ImageBox>();
  const [drawing, setDrawing] = useState(false);
  const [note, setNote] = useState("");
  const saving = useSignal<symbol | undefined>(undefined);
  const picture = useRef<HTMLImageElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const markButton = useRef<HTMLButtonElement>(null);
  const drag = useRef<Drag>();
  const save = image && download?.(image);
  const connection = useContext(ConnectionStatus);
  const markable = !!image?.path && !!beginAddNote;
  const noteReason = image && !image.path ? labels.noLocalFile : undefined;
  const showNote = !!box && !drawing && hasArea(box);
  const reset = () => { saving.value = undefined; setZoom(1); setMarking(false); setBox(undefined); setDrawing(false); setNote(""); drag.current = undefined; };
  useLayoutEffect(() => { if (!open) reset(); }, [open]);
  useLayoutEffect(() => { if (showNote) form.current?.querySelector("textarea")?.focus(); }, [showNote]);
  const go = (target: number) => {
    if (target < 0 || target >= count || target === current) return;
    // Keep focus on a surviving control when the pressed end control becomes disabled.
    if (target === 0 && document.activeElement === previous.current) next.current?.focus();
    if (target === count - 1 && document.activeElement === next.current) previous.current?.focus();
    reset();
    onIndex(target);
  };
  const point = (event: PointerEvent): Point => {
    const rect = picture.current!.getBoundingClientRect();
    return { x: clamp((event.clientX - rect.left) / (rect.width || 1)), y: clamp((event.clientY - rect.top) / (rect.height || 1)) };
  };
  const stopDrag = () => { drag.current = undefined; setDrawing(false); };
  const cancelNote = () => { saving.value = undefined; setBox(undefined); setMarking(false); setNote(""); markButton.current?.focus(); };
  async function submit() {
    const path = image?.path;
    const img = picture.current;
    const text = note.trim();
    if (!box || !path || !img || !text || saving.peek()) return;
    const addNote = beginAddNote?.();
    if (!addNote) return;
    const attempt = saving.value = Symbol();
    try {
      const bounds = noteBounds(box);
      const file = await crop(img, box, cropName(path, bounds));
      if (saving.peek() === attempt && addNote({ path, bounds, text, line: areaNoteLine(path, bounds, text), crop: file })) onClose();
    } catch { /* The note stays in the form; nothing was added. */ }
    finally { if (saving.peek() === attempt) saving.value = undefined; }
  }
  return <WorkSheet t={t} open={open} title={open ? labels.title(current + 1, count) : labels.image} onClose={onClose}
    close={{ focus: "initial" }} getReturnFocusTarget={getReturnFocusTarget} keyShortcuts="ArrowLeft ArrowRight"
    onKeyDown={event => {
      if (event.defaultPrevented || isImeKeydown(event) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return;
      if (event.key === "ArrowLeft") { event.preventDefault(); go(current - 1); }
      else if (event.key === "ArrowRight") { event.preventDefault(); go(current + 1); }
    }}>
    {image ? <div class="image-viewer" data-image-viewer="" data-note={showNote || undefined}>
      <div class="image-viewer-stage" data-marking={marking || undefined} data-zoomed={zoom > 1 || undefined}
        style={marking ? { touchAction: "none" } : undefined}>
        <div class="image-viewer-surface" style={{ inlineSize: `${zoom * 100}%` }}
          onPointerDown={event => {
            // Outside marking mode the zoomed stage pans by native scrolling.
            if (!marking || (event.pointerType === "mouse" && event.button !== 0)) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture?.(event.pointerId);
            drag.current = { pointer: event.pointerId, anchor: point(event) };
            setBox(undefined); setNote(""); setDrawing(true);
          }}
          onPointerMove={event => {
            const active = drag.current;
            if (active?.pointer !== event.pointerId) return;
            setBox(boxBetween(active.anchor, point(event)));
          }}
          onPointerUp={event => {
            const active = drag.current;
            if (active?.pointer !== event.pointerId) return;
            const final = boxBetween(active.anchor, point(event));
            setBox(hasArea(final) ? final : undefined);
            stopDrag();
          }}
          onPointerCancel={event => {
            if (drag.current?.pointer !== event.pointerId) return;
            setBox(undefined);
            stopDrag();
          }}>
          <img ref={picture} src={image.src} alt={image.alt} draggable={false} />
          {box ? <span class="image-viewer-box" data-whole={box === WHOLE_IMAGE || undefined}
            style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }} /> : null}
        </div>
      </div>
      {showNote ? <form ref={form} class="image-viewer-note" onSubmit={event => { event.preventDefault(); void submit(); }}>
        <MultilineField label={labels.noteLabel} rows={2} value={note} onInput={event => setNote(event.currentTarget.value)} />
        <div class="image-viewer-note-actions">
          <Button variant="ghost" onClick={cancelNote}>{labels.cancelNote}</Button>
          <Button variant="primary" type="submit" state={saving.value ? running(labels.pending) : !markable || !note.trim() ? UNAVAILABLE : undefined}>{labels.addNote}</Button>
        </div>
      </form> : null}
      <div class="image-viewer-tools">
        <div class="image-viewer-group">
          <IconButton buttonRef={previous} glyph="viewer.previous" label={labels.previous} state={current === 0 ? UNAVAILABLE : undefined} onClick={() => go(current - 1)} />
          <IconButton buttonRef={next} glyph="viewer.next" label={labels.next} state={current >= count - 1 ? UNAVAILABLE : undefined} onClick={() => go(current + 1)} />
        </div>
        <div class="image-viewer-group">
          <IconButton glyph="viewer.zoomOut" label={labels.zoomOut} state={zoom <= 1 || marking ? UNAVAILABLE : undefined} onClick={() => setZoom(Math.max(1, zoom - ZOOM_STEP))} />
          <Button variant="plain" aria-label={labels.fit(Math.round(zoom * 100))} state={marking ? UNAVAILABLE : undefined} onClick={() => setZoom(1)}><span class="image-viewer-zoom">{Math.round(zoom * 100)}%</span></Button>
          <IconButton glyph="viewer.zoomIn" label={labels.zoomIn} state={zoom >= ZOOM_MAX || marking ? UNAVAILABLE : undefined} onClick={() => setZoom(Math.min(ZOOM_MAX, zoom + ZOOM_STEP))} />
        </div>
        {save ? <div class="image-viewer-group">
          <IconButton glyph="artifact.download" label={save.label} {...controlOf(save.block, connection)} onClick={save.run} />
          {save.words ? <span role="alert" class="image-viewer-words">{save.words}</span> : null}
        </div> : null}
        <div class="image-viewer-group">
          <Button variant="plain" buttonRef={markButton} aria-pressed={marking} tooltipSlot reason={noteReason} state={!markable && !noteReason ? UNAVAILABLE : undefined} onClick={() => {
            saving.value = undefined; setMarking(!marking); setBox(undefined); setNote(""); setZoom(1);
          }}>{labels.markArea}</Button>
          <Button variant="ghost" tooltipSlot reason={noteReason} state={!markable && !noteReason ? UNAVAILABLE : undefined} onClick={() => { saving.value = undefined; setMarking(false); setZoom(1); setNote(""); setBox(WHOLE_IMAGE); }}>{labels.noteWhole}</Button>
        </div>
      </div>
    </div> : null}
  </WorkSheet>;
}

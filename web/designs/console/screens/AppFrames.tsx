import { createContext } from "preact";
import { useContext, useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { signal } from "@preact/signals";
import type { DesignContext } from "../../../ui-core/src";
import { appTabKey } from "../../../ui-core/src/apps";
import { appDocument } from "../../../ui-core/src/arrangement";
import { AppFrame } from "../system/components/AppFrame";
import { useAppFrameRelay } from "./app-frame-relay";

/** A slot's box in the coordinates of the layer's containing block, the shell. */
type AppRect = { left: number; top: number; width: number; height: number };
/** Where the panes show open Apps, by id, and their frames: the one place a pane and the layer meet. */
export class AppPlaces {
  readonly rects = signal<ReadonlyMap<number, AppRect>>(new Map());
  readonly frames = new Map<number, HTMLIFrameElement>();
  place(id: number, rect?: AppRect): void {
    const next = new Map(this.rects.peek());
    if (rect) next.set(id, rect); else next.delete(id);
    this.rects.value = next;
  }
}
export const AppPlaceContext = createContext<AppPlaces | null>(null);

/**
 * Every open App's frame, in the order opened, under the shell itself: a frame that changes its parent or its order
 * loads its page again. A frame is shown at its pane's slot; one without a slot is hidden.
 */
export function AppFrames({ context }: { context: DesignContext }) {
  const model = context.model;
  const places = useContext(AppPlaceContext)!;
  const rects = places.rects.value;
  const builtin = context.prefs.value.theme;
  const fallback = useMemo(() => ({theme: builtin}), [builtin]);
  const frames = useAppFrameRelay(model, context.customThemes?.frameTheme?.value ?? fallback);
  const guards = [useRef<HTMLSpanElement>(null), useRef<HTMLSpanElement>(null)];
  const from = useRef<number>();
  const leaving = (tabIndex: number) => { for (const guard of guards) guard.current!.tabIndex = tabIndex; };
  // Out of a frame, the focus goes to an edge of that App's own pane, and the browser goes on from there.
  const guard = (index: number) => <span ref={guards[index]} tabIndex={-1} onFocus={() => {
    leaving(-1);
    document.querySelector<HTMLElement>(`[data-app-edge="${from.current}:${index}"]`)?.focus();
  }} />;
  const tabs = model.apps.tabs.value;
  return <div class="app-frames">
    {guard(0)}
    {tabs.map(tab => <AppFrame key={`${tab.id}:${tab.url}`} title={tab.title} url={tab.url} hidden={!rects.has(tab.id)} style={rects.get(tab.id)}
      onFocus={() => {
        from.current = tab.id;
        leaving(0);
        // A click in the App enters its pane.
        const key = appDocument(tab.name, tab.query);
        const pane = model.conversationProjection.peek()?.panes.find(rect => rect.selected.selected === key);
        if (pane) model.conversationTabAct({ kind: "focus", pane: pane.selected.key });
      }} onBlur={event => { if (!guards.some(guard => guard.current === event.relatedTarget)) leaving(-1); }}
      frameRef={el => {
        if (el) { frames.current.set(appTabKey(tab.name, tab.query), el); places.frames.set(tab.id, el); }
        else { frames.current.delete(appTabKey(tab.name, tab.query)); places.frames.delete(tab.id); }
      }} />)}
    {guard(1)}
  </div>;
}

/** The place of the open App `id` in its pane, between the pane's edges; Tab goes through it into the App's frame. */
export function AppFrameSlot({ id }: { id: number }) {
  const places = useContext(AppPlaceContext);
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!places) return;
    // In the layer's own coordinates: whatever moves the shell moves the layer with it, in the same paint.
    let mine: AppRect | undefined;
    const measure = () => {
      const origin = document.querySelector<HTMLElement>(".app-frames")?.offsetParent, box = slot.current!.getBoundingClientRect();
      const at = origin?.getBoundingClientRect() ?? { left: 0, top: 0 };
      places.place(id, mine = { left: box.left - at.left - (origin?.clientLeft ?? 0), top: box.top - at.top - (origin?.clientTop ?? 0), width: box.width, height: box.height });
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(slot.current!);
    addEventListener("resize", measure);
    addEventListener("scroll", measure, true);
    return () => {
      observer?.disconnect();
      removeEventListener("resize", measure);
      removeEventListener("scroll", measure, true);
      // A slot of the same App in another pane may have measured first.
      if (places.rects.peek().get(id) === mine) places.place(id);
    };
  }, [places, id]);
  return <>
    <span tabIndex={-1} data-app-edge={`${id}:0`} />
    <div ref={slot} class="appframe-slot" tabIndex={0} onFocus={() => places?.frames.get(id)?.focus()} />
    <span tabIndex={-1} data-app-edge={`${id}:1`} />
  </>;
}

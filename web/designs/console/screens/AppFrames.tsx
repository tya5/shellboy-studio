import { createContext } from "preact";
import { useContext, useLayoutEffect, useMemo, useRef } from "preact/hooks";
import type { Signal } from "@preact/signals";
import type { DesignContext } from "../../../ui-core/src";
import { appTabKey } from "../../../ui-core/src/apps";
import { AppFrame } from "../system/components/AppFrame";
import { useAppFrameRelay } from "./app-frame-relay";

/** The open App a page shows, and where: its slot's box in the coordinates of the layer's containing block, the shell. */
export type AppPlace = { id: number; left: number; top: number; width: number; height: number };
export const AppPlaceContext = createContext<Signal<AppPlace | undefined> | null>(null);

/**
 * Every open App's frame, in the order opened, under the shell itself: a frame that changes its parent or its order
 * loads its page again. A page shows one in its slot by `AppPlaceContext`; every other frame is hidden.
 */
export function AppFrames({ context }: { context: DesignContext }) {
  const model = context.model;
  const place = useContext(AppPlaceContext)!.value;
  const builtin = context.prefs.value.theme;
  const fallback = useMemo(() => ({theme: builtin}), [builtin]);
  const frames = useAppFrameRelay(model, context.customThemes?.frameTheme?.value ?? fallback);
  const tabs = model.apps.tabs.value;
  return <div class="app-frames" style={place && { left: place.left, top: place.top, width: place.width, height: place.height }}>
    {tabs.map(tab => <AppFrame key={`${tab.id}:${tab.url}`} title={tab.title} url={tab.url} hidden={tab.id !== place?.id}
      frameRef={el => { if (el) frames.current.set(appTabKey(tab.name, tab.query), el); else frames.current.delete(appTabKey(tab.name, tab.query)); }} />)}
  </div>;
}

/** The place of the open App `id` in a page. */
export function AppFrameSlot({ id }: { id: number }) {
  const place = useContext(AppPlaceContext);
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!place) return;
    // In the layer's own coordinates: whatever moves the shell moves the layer with it, in the same paint.
    const measure = () => {
      const origin = document.querySelector<HTMLElement>(".app-frames")?.offsetParent, box = slot.current!.getBoundingClientRect();
      const at = origin?.getBoundingClientRect() ?? { left: 0, top: 0 };
      place.value = { id, left: box.left - at.left - (origin?.clientLeft ?? 0), top: box.top - at.top - (origin?.clientTop ?? 0), width: box.width, height: box.height };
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
      if (place.peek()?.id === id) place.value = undefined;
    };
  }, [place, id]);
  return <div ref={slot} class="appframe-slot" />;
}

import { createContext } from "preact";
import { useContext, useLayoutEffect, useMemo, useRef } from "preact/hooks";
import type { Signal } from "@preact/signals";
import type { DesignContext } from "../../../ui-core/src";
import { appTabKey } from "../../../ui-core/src/apps";
import { AppFrame } from "../system/components/AppFrame";
import { useAppFrameRelay } from "./app-frame-relay";

/** The open App a page shows, and where: its slot's box in the viewport. */
export type AppPlace = { id: number; left: number; top: number; width: number; height: number };
export const AppPlaceContext = createContext<Signal<AppPlace | undefined> | null>(null);

const frameId = (id: number) => `app-frame-${id}`;
const TABBABLE = "a[href],button,input,select,textarea,iframe,[tabindex]";

/** Moves the focus to the control before or after `from`, past the frames, which are elsewhere in the document. */
function step(from: Element, forward: boolean) {
  const order = forward ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING;
  const next = [...document.querySelectorAll<HTMLElement>(TABBABLE)].filter(e => e.tabIndex >= 0 && !e.matches(":disabled")
    && e.getClientRects().length > 0 && !e.closest(".app-frames") && from.compareDocumentPosition(e) & order);
  const target = forward ? next[0] : next.at(-1);
  if (target) target.focus(); else (document.activeElement as HTMLElement | null)?.blur();
}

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
  const guards = [useRef<HTMLSpanElement>(null), useRef<HTMLSpanElement>(null)];
  // The guards take the focus only on its way out of a frame, and hand it to the control around the frame's slot.
  const leaving = (tabIndex: number) => { for (const guard of guards) guard.current!.tabIndex = tabIndex; };
  const guard = (index: number) => <span ref={guards[index]} tabIndex={-1} onFocus={() => {
    leaving(-1);
    const slot = place && document.querySelector(`[data-app-slot="${place.id}"]`);
    if (slot) step(slot, index === 1);
  }} />;
  const tabs = model.apps.tabs.value;
  return <div class="app-frames" style={place && { left: place.left, top: place.top, width: place.width, height: place.height }}>
    {guard(0)}
    {tabs.map(tab => <AppFrame key={`${tab.id}:${tab.url}`} id={frameId(tab.id)} tabIndex={-1} title={tab.title} url={tab.url} hidden={tab.id !== place?.id}
      onFocus={() => leaving(0)} onBlur={event => { if (!guards.some(guard => guard.current === event.relatedTarget)) leaving(-1); }}
      frameRef={el => { if (el) frames.current.set(appTabKey(tab.name, tab.query), el); else frames.current.delete(appTabKey(tab.name, tab.query)); }} />)}
    {guard(1)}
  </div>;
}

/** The place of the open App `id` in a page; the Tab key goes through it into the App's frame. */
export function AppFrameSlot({ id }: { id: number }) {
  const place = useContext(AppPlaceContext);
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!place) return;
    const measure = () => { const { left, top, width, height } = slot.current!.getBoundingClientRect(); place.value = { id, left, top, width, height }; };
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
  return <div ref={slot} class="appframe-slot" tabIndex={0} data-app-slot={id} onFocus={() => document.getElementById(frameId(id))?.focus()} />;
}

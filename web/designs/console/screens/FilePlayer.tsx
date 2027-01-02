import { useContext, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ImageRead } from "../system/components/RetainedImage";
import { PlaybackOwner } from "../system/playback";

/**
 * A film or a sound in its frame, with the browser's own controls (Studio issue 769). It keeps the address it began
 * with, so a lost connection or a restarted Core takes nothing from what stands or plays. The new connection's address
 * comes with the next press, or after a failure; then it stands at its place. `places` are the open Thread's.
 */
export function FilePlayer({ kind, label, read, place, places, onReady, onFail }: {
  kind: "video" | "audio"; label: string; read: ImageRead | undefined; place: string; places: Map<string, number> | undefined;
  onReady: () => void; onFail: () => void;
}) {
  const playback = useContext(PlaybackOwner);
  const [held, hold] = useState(read);
  const [failedGeneration, fail] = useState<number>();
  const player = useMemo(() => Symbol(), []);
  const initialPlaces = useMemo(() => new WeakMap<HTMLMediaElement, number>(), []);
  const mounted = useRef<HTMLMediaElement>();
  const active = held ?? (read?.generation === failedGeneration ? undefined : read);
  const attempt = active && JSON.stringify([active.url, active.generation]);
  const remember = (element: HTMLMediaElement) => {
    if (element.readyState === 0 || initialPlaces.get(element) === element.currentTime) return;
    initialPlaces.delete(element);
    // The start is where every player stands anyway.
    if (element.ended || element.currentTime === 0) places?.delete(place);
    else places?.set(place, element.currentTime);
  };
  useLayoutEffect(() => () => playback.gaveUp(player), []);
  useLayoutEffect(() => {
    if (active !== held) hold(active);
    const element = mounted.current;
    if (element) initialPlaces.set(element, 0);
    return () => { if (element) { remember(element); playback.stopped(element); } };
  }, [attempt]);
  if (!active) return null;
  const common = {
    src: active.url, controls: true, preload: "metadata" as const, "aria-label": label,
    // The browser's own download would ask for the whole file here; the foot has Download.
    controlsList: "nodownload",
    onLoadedMetadata: ({ currentTarget: element }: { currentTarget: HTMLMediaElement }) => {
      const at = places?.get(place) ?? 0;
      if (initialPlaces.has(element)) initialPlaces.set(element, at);
      if (at) element.currentTime = at;
      if (playback.resumes(player)) void element.play().catch(() => {});
      onReady();
    },
    onPlay: ({ currentTarget: element }: { currentTarget: HTMLMediaElement }) => {
      initialPlaces.delete(element);
      playback.started(element);
      if (read && read.url !== active.url) { playback.resumeLater(player); hold(read); }
    },
    onPause: ({ currentTarget: element }: { currentTarget: HTMLMediaElement }) => { remember(element); playback.stopped(element); },
    onSeeked: ({ currentTarget: element }: { currentTarget: HTMLMediaElement }) => remember(element),
    onEnded: ({ currentTarget: element }: { currentTarget: HTMLMediaElement }) => remember(element),
    // With a newer connection's address at hand there is nothing to ask: that one is read next.
    onError: () => { playback.gaveUp(player); fail(active.generation); hold(undefined); if (read?.generation === active.generation) onFail(); },
  };
  return kind === "video" ? <video key={attempt} {...common} ref={element => { if (element) mounted.current = element; }} playsInline />
    : <audio key={attempt} {...common} ref={element => { if (element) mounted.current = element; }} />;
}

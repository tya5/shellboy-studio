import { Fragment, type ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

export type ImageRead = { url: string; generation: number; accepted?: string };

type NativeImage = { src: string; onLoad?: () => void; onError?: () => void };

/** Mounted by authorized occurrence, not by connection or snapshot. */
export function RetainedImage({ read, image, unavailable, pending }: {
  read?: ImageRead;
  image: (props: NativeImage) => ComponentChildren;
  unavailable: ComponentChildren;
  pending?: ComponentChildren;
}) {
  const [shown, show] = useState<ImageRead>();
  const [failure, fail] = useState<ImageRead>();
  const blocked = failure && (!read || failure.url === read.url && failure.generation === read.generation && failure.accepted === read.accepted);
  const active = shown ?? (blocked ? undefined : read);
  const attempt = active && JSON.stringify([active.url, active.generation]);
  const mountedAttempt = useRef<string>();
  useLayoutEffect(() => {
    mountedAttempt.current = attempt;
    return () => { mountedAttempt.current = undefined; };
  }, [attempt]);
  if (!active) return blocked ? unavailable : pending ?? null;
  return <Fragment key={attempt}>{image(shown ? { src: shown.url } : {
    src: active.url,
    onLoad: () => { if (mountedAttempt.current === attempt) show(active); },
    onError: () => { if (mountedAttempt.current === attempt) fail(active); },
  })}</Fragment>;
}

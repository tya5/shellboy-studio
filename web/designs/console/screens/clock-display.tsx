import { formatSidebarAge } from "./sidebar-age";
import { computed, type ReadonlySignal } from "@preact/signals";
import { useLayoutEffect, useMemo, useState } from "preact/hooks";
import { formatClock, formatDuration, parseTime, type Lang } from "../../../ui-core/src";

/** Subscribe to the formatted value, never to the raw clock in a render. */
export function useClockText<T>(clock: ReadonlySignal<T> | undefined, format: (now: T) => string | undefined, inputs: readonly unknown[]): string | undefined {
  return useMemo(() => computed(() => clock === undefined ? undefined : format(clock.value)), [clock, ...inputs]).value;
}

export function ClockTime({ dateKey, at, language, seconds = false }: { dateKey: ReadonlySignal<string>; at: string | undefined; language: Lang; seconds?: boolean }) {
  return <>{useClockText(dateKey, key => formatClock(at, seconds, key, language), [at, seconds, language])}</>;
}

function SidebarAge({ clock, at }: { clock: ReadonlySignal<number>; at: string }) {
  return <>{useClockText(clock, now => formatSidebarAge(at, now), [at])}</>;
}

export function sidebarAge(clock: ReadonlySignal<number> | undefined, at: string | undefined) {
  return clock && at && parseTime(at) !== undefined ? <SidebarAge clock={clock} at={at} /> : undefined;
}

/** Follow the actual layout, including an ancestor hidden by a container query. */
export function useClockPane() {
  const [node, ref] = useState<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);
  useLayoutEffect(() => {
    if (!node) return;
    const publish = () => {
      for (let current: HTMLElement | null = node; current; current = current.parentElement) {
        if (getComputedStyle(current).display === "none") { setVisible(false); return; }
      }
      setVisible(true);
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return { ref, visible: node !== null && visible };
}

export function ClockElapsed({ clock, started }: { clock: ReadonlySignal<number>; started: number }) {
  return <>{useClockText(clock, now => formatDuration(Math.max(0, now - started)), [started])}</>;
}

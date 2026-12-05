import { effect } from '@preact/signals-core';

/** Resolve on a publication by the signals read by select; never schedule a retry. */
export function signalArrival<T>(select: () => T | undefined) {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(receive => { resolve = receive; });
  let stop: (() => void) | undefined;
  let arrived = false;
  stop = effect(() => {
    const selected = select();
    if (selected === undefined) return;
    arrived = true;
    stop?.();
    resolve(selected);
  });
  if (arrived) stop();
  return { promise, dispose: stop };
}

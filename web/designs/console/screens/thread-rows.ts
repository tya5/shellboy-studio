import { useSignal } from "@preact/signals";
import { useLayoutEffect } from "preact/hooks";
import type { ShellboyData } from "../../../data/src";

/**
 * Reads the rows of the Threads this screen names and holds them while it is mounted (Studio issue 587).
 * Pass only the IDs on screen; `model.rowById` then has their title.
 */
export function useThreadRows(data: Pick<ShellboyData, "trackThreadRows"> | undefined, ids: readonly string[]): void {
  const shown = useSignal(ids);
  const key = JSON.stringify(ids);
  useLayoutEffect(() => { shown.value = ids; }, [key]);
  useLayoutEffect(() => data?.trackThreadRows(() => shown.value), [data]);
}

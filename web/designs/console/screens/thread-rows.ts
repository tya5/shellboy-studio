import { useLayoutEffect, useMemo } from "preact/hooks";
import { useSignal } from "@preact/signals";
import type { ShellboyData } from "../../../data/src";
import { rowsOf, type ShownRows } from "../../../ui-core/src/threads";

/**
 * The rows of the Threads this screen shows, by ID (Studio issues 587, 612). The screen is notified only when one
 * of these rows changes, arrives or leaves the store. `hold` keeps the rows read and current while the screen is
 * mounted; without it another owner holds them, and a row it does not hold is absent.
 */
export function useThreadRows(data: Pick<ShellboyData, "threadRows" | "trackThreadRows"> | undefined, ids: readonly string[], hold = true): ShownRows {
  const key = JSON.stringify(ids);
  const shown = useSignal(ids);
  useLayoutEffect(() => { shown.value = ids; }, [key]);
  useLayoutEffect(() => hold ? data?.trackThreadRows(() => shown.value) : undefined, [data, hold]);
  const rows = useMemo(() => data && rowsOf(data, () => ids), [data, key]);
  return rows?.value ?? none;
}

const none: ShownRows = new Map();

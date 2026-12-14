// Opt-in diagnostics only. No scheduling, observers, storage, or network delivery.
const LIMIT = 4096;
const enabled = typeof location !== "undefined" && new URLSearchParams(location.search).has("trace-scroll");

type Fields = Record<string, unknown>;

export function createTrace(limit: number) {
  const entries: Fields[] = [];
  let next = 0;
  return {
    record(entry: Fields) {
      entries[next % limit] = { seq: next++, ...entry };
    },
    snapshot() {
      const start = Math.max(0, next - limit);
      return { dropped: start, entries: Array.from({ length: next - start }, (_, i) => entries[(start + i) % limit]) };
    },
  };
}

const trace = enabled ? createTrace(LIMIT) : undefined;
if (trace) Object.assign(window, { studioScrollTrace: () => JSON.stringify(trace.snapshot(), null, 2) });

const heights = trace ? new WeakMap<Element, number>() : undefined;
const native = trace ? new WeakMap<Element, number>() : undefined;

export const viewportTrace = trace && {
  record(box: HTMLElement, source: string, fields?: Fields) {
    const top = box.scrollTop;
    const rect = box.getBoundingClientRect();
    const edge = rect.top + box.clientTop;
    let anchor: { row: string | undefined; offset: number } | undefined;
    for (const node of box.querySelectorAll<HTMLElement>("[data-viewport-key]")) {
      const row = node.getBoundingClientRect();
      if (row.height > 0 && row.bottom > edge && row.top < edge + box.clientHeight) {
        anchor = { row: node.dataset.viewportKey, offset: row.top - edge };
        break;
      }
    }
    trace.record({ t: performance.now(), source, before: native!.get(box) ?? top, after: top,
      scrollHeight: box.scrollHeight, clientHeight: box.clientHeight, anchor, ...fields });
    native!.set(box, top);
  },
  recordData(source: string, fields: Fields) {
    trace.record({ t: performance.now(), source, ...fields });
  },
  height(node: Element, after: number) {
    const before = heights!.get(node);
    heights!.set(node, after);
    return before;
  },
};

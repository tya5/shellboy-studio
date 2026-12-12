import { batch, signal } from "@preact/signals-core";
import type { LayoutFiles } from "../ui-core/src/design";
import { MAX_LAYOUT_BYTES, type LayoutRejection } from "../ui-core/src/layout";
import { isCustomThemeId } from "../ui-core/src/prefs";

const revisionPattern = /^[a-f0-9]{64}$/;
export function createLayoutFiles(saved: string | undefined, persist: (id: string | undefined) => void, validate: (source: string) => LayoutRejection | undefined | Promise<LayoutRejection | undefined>): LayoutFiles & { restore(): Promise<void> } {
  const catalogue = signal<LayoutFiles["catalogue"]["value"]>(undefined);
  const source = signal<string>();
  const selected = signal<string>();
  const rejection = signal<LayoutRejection>();
  const busy = signal(false);
  let read: AbortController | undefined;
  let scan: AbortController | undefined;
  let restoreId = saved;
  function closeCatalogue() { scan?.abort(); scan = undefined; }
  async function load(id: string, revision?: string | null, remember = false) {
    read?.abort();
    const request = read = new AbortController();
    busy.value = true;
    let next: string | undefined;
    let reason: LayoutRejection | undefined;
    try {
      if (revision === null || !isCustomThemeId(id)) reason = "read";
      else {
        const response = await fetch(`/layout-files/${id}`, {cache: "no-store", signal: request.signal});
        if (response.status === 413) reason = "size";
        else if (!response.ok) reason = "read";
        else if (revision !== undefined && response.headers.get("etag") !== `"${revision}"`) reason = "changed";
        else {
          const bytes = await response.arrayBuffer();
          if (bytes.byteLength > MAX_LAYOUT_BYTES) reason = "size";
          else {
            try { next = new TextDecoder("utf-8", {fatal: true}).decode(bytes); }
            catch { reason = "json"; }
            if (next !== undefined) reason = await validate(next);
          }
        }
      }
    } catch { reason = "read"; }
    if (read !== request) return;
    read = undefined;
    batch(() => {
      source.value = reason ? undefined : next;
      rejection.value = reason;
      selected.value = reason ? undefined : id;
      if (remember) persist(reason ? undefined : id);
      busy.value = false;
    });
  }
  return {
    catalogue, source, selected, rejection, busy, closeCatalogue,
    async refresh() {
      closeCatalogue();
      const request = scan = new AbortController();
      catalogue.value = undefined;
      try {
        const response = await fetch("/layout-files", {cache: "no-store", signal: request.signal});
        if (!response.ok) throw Error("read");
        const value: unknown = await response.json();
        if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("shape");
        const entries = Object.entries(value);
        if (entries.length > 64) throw Error("bounds");
        const files = entries.map(([id, revision]) => {
          if (!isCustomThemeId(id) || (revision !== null && (typeof revision !== "string" || !revisionPattern.test(revision)))) throw Error("entry");
          return {id, revision};
        });
        if (scan === request) catalogue.value = files;
      } catch { if (scan === request) catalogue.value = false; }
      finally { if (scan === request) scan = undefined; }
    },
    async restore() { const id = restoreId; restoreId = undefined; if (id) await load(id); },
    async select(id, revision) { restoreId = undefined; await load(id, revision, true); },
    reset() {
      restoreId = undefined;
      read?.abort(); read = undefined;
      batch(() => { source.value = undefined; selected.value = undefined; rejection.value = undefined; busy.value = false; persist(undefined); });
    },
  };
}

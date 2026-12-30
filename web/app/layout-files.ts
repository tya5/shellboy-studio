import { batch, signal } from "@preact/signals-core";
import { catalogueFiles, type LayoutFiles } from "../ui-core/src/design";
import { MAX_LAYOUT_BYTES, type ConsoleLayout, type LayoutAdmission, type LayoutRejection } from "../ui-core/src/layout";
import { isCustomThemeId } from "../ui-core/src/prefs";

const revisionPattern = /^[a-f0-9]{64}$/;
export function createLayoutFiles(saved: string | undefined, persist: (id: string | undefined) => void, admit: (source: string) => LayoutAdmission | Promise<LayoutAdmission>): LayoutFiles & { restore(): Promise<void> } {
  const catalogue = signal<LayoutFiles["catalogue"]["value"]>({ status: "loading" });
  const arrangement = signal<ConsoleLayout>();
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
    let next: ConsoleLayout | undefined;
    let refusal: LayoutRejection | undefined;
    try {
      if (revision === null || !isCustomThemeId(id)) refusal = {reason: "read"};
      else {
        const response = await fetch(`/layout-files/${id}`, {cache: "no-store", signal: request.signal});
        if (response.status === 413) refusal = {reason: "size"};
        else if (!response.ok) refusal = {reason: "read"};
        else if (revision !== undefined && response.headers.get("etag") !== `"${revision}"`) refusal = {reason: "changed"};
        else {
          const bytes = await response.arrayBuffer();
          if (bytes.byteLength > MAX_LAYOUT_BYTES) refusal = {reason: "size"};
          else {
            let decoded: string | undefined;
            try { decoded = new TextDecoder("utf-8", {fatal: true}).decode(bytes); }
            catch { refusal = {reason: "json"}; }
            if (decoded !== undefined) {
              const result = await admit(decoded);
              if (result.ok) next = result.layout;
              else refusal = result.rejection;
            }
          }
        }
      }
    } catch { refusal = {reason: "read"}; }
    if (read !== request) return;
    read = undefined;
    batch(() => {
      arrangement.value = next;
      rejection.value = refusal;
      selected.value = refusal ? undefined : id;
      if (remember) persist(refusal ? undefined : id);
      busy.value = false;
    });
  }
  return {
    catalogue, arrangement, selected, rejection, busy, closeCatalogue,
    async refresh() {
      closeCatalogue();
      const request = scan = new AbortController();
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
        if (scan === request) catalogue.value = { status: "complete", files };
      } catch { if (scan === request) catalogue.value = { status: "failed", files: catalogueFiles(catalogue.peek()) }; }
      finally { if (scan === request) scan = undefined; }
    },
    async restore() { const id = restoreId; restoreId = undefined; if (id) await load(id); },
    async select(id, revision) { restoreId = undefined; await load(id, revision, true); },
    reset() {
      restoreId = undefined;
      read?.abort(); read = undefined;
      batch(() => { arrangement.value = undefined; selected.value = undefined; rejection.value = undefined; busy.value = false; persist(undefined); });
    },
  };
}

import { useEffect, useState } from "preact/hooks";
import { CAPABILITY_ATTACHMENT_PAGE, type AttachmentDetails, type HistoryItem } from "../../../data/src";
import { Cancel } from "../../../data/src/operations";
import type { AppModel } from "../../../ui-core/src";

const empty = new Map<string, AttachmentDetails[]>();

export function useSavedImages(model: AppModel, nodes: readonly HistoryItem[] | undefined) {
  const owner = model.data.owner.value;
  const thread = model.handle.value?.threadId;
  const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
  const enabled = model.data.desktop.value && model.data.capabilities.value.includes(CAPABILITY_ATTACHMENT_PAGE);
  const wanted = JSON.stringify(nodes?.flatMap(row => row.kind === "user" && row.node_id ? [row.node_id] : []) ?? []);
  const scope = JSON.stringify([instance, thread]);
  const [cut, setCut] = useState<{ scope: string; rows: typeof empty }>();
  useEffect(() => {
    const visible = new Set<string>(JSON.parse(wanted));
    if (!thread || !instance || !enabled || !visible.size) return;
    const cancel = new Cancel();
    // The pinned list has no source-node selector. Read its existing 50-row pages
    // independently of Activity, and retain only matches for this History cut.
    void (async () => {
      const rows = new Map<string, AttachmentDetails[]>();
      const cursors = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await model.data.operations.attachmentList(thread, cursor, { cancel });
        if (cancel.cancelled || model.data.owner.peek() !== owner || model.handle.peek()?.threadId !== thread || !page.ok) return;
        for (const row of page.value.items) {
          if (!visible.has(row.source_node_id) || row.kind !== "image" || !row.managed) continue;
          const images = rows.get(row.source_node_id) ?? [];
          if (!images.some(image => image.attachment_id === row.attachment_id)) images.push(row);
          rows.set(row.source_node_id, images);
        }
        cursor = page.value.next_cursor ?? undefined;
        if (cursor && cursors.has(cursor)) return;
        if (cursor) cursors.add(cursor);
      } while (cursor);
      setCut({ scope, rows });
    })();
    return () => cancel.cancel();
  }, [model, owner, thread, instance, enabled, wanted, scope]);
  return cut?.scope === scope && enabled ? cut.rows : empty;
}

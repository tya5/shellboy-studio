import { useRef, useState } from "preact/hooks";
import type { AppModel } from "../../../ui-core/src";
import { addDraftImages, composerImageTypes, uploadComposerImage, type DraftImage } from "../../../ui-core/src/composer-images";
import { Button } from "../system/components/Button";
import { ComposerImagePicker } from "../system/components/Composer";
import { Notice } from "../system/components/Notice";

// Temporary controls until the draft presentation is approved.
export function useComposerImages(model: AppModel, enabled: boolean) {
  const t = model.t.value;
  const owner = model.data.owner.value;
  const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
  const thread = model.handle.value?.threadId;
  const allowed = enabled && model.data.desktop.value;
  const drafts = useRef(new Map<string, DraftImage[]>());
  const working = useRef(false);
  const [, redraw] = useState(0);
  const update = () => redraw(n => n + 1);
  const key = thread && instance ? JSON.stringify([instance, thread]) : undefined;
  const rows = allowed && key ? drafts.current.get(key) ?? [] : [];
  const save = (scope: string, items: DraftImage[]) => {
    drafts.current.delete(scope);
    if (items.length) drafts.current.set(scope, items);
    if (drafts.current.size > 16) drafts.current.delete(drafts.current.keys().next().value!);
    update();
  };
  const pick = (files: readonly File[]) => {
    if (!allowed || !key || working.current || !files.length) return;
    save(key, [...rows, ...files.map(file => ({ file }))]);
  };
  return {
    busy: working.current,
    blocked: rows.some(row => row.result?.status === "unconfirmed"),
    picker: allowed ? <ComposerImagePicker label={t("composer.images.attach")} accept={composerImageTypes} disabled={!key || working.current} onPick={pick} /> : undefined,
    status: working.current || rows.length ? <Notice tone={rows.some(row => row.result?.status === "refused") ? "bad" : undefined}>
      {working.current && <div>{t("composer.images.uploading")}</div>}
      {rows.map((row, index) => <div key={index}><bdi>{row.file.name}</bdi>{row.result && <> · {t(`composer.images.${row.result.status}`)}{"reason" in row.result && row.result.reason ? `: ${row.result.reason}` : ""}</>}
        {!working.current && row.result?.status !== "accepted" && <Button variant="ghost" aria-label={t("composer.images.removeFile", { name: row.file.name })} onClick={() => key && save(key, rows.filter((_, i) => i !== index))}>{t("composer.images.remove")}</Button>}</div>)}
    </Notice> : undefined,
    paste: allowed ? (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files ?? []).filter(file => file.type.startsWith("image/"));
      if (key && !working.current && files.length) {
        pick(files);
        if (!event.clipboardData?.getData("text/plain")) event.preventDefault();
      }
    } : undefined,
    drop: allowed ? (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      pick(Array.from(event.dataTransfer.files));
    } : undefined,
    dragOver: allowed ? (event: DragEvent) => { if (event.dataTransfer?.types.includes("Files")) event.preventDefault(); } : undefined,
    async send(text: string, reserved?: () => void): Promise<boolean> {
      if (!rows.length) return model.send(text, reserved);
      if (!key || !thread || !instance || working.current) return false;
      const handle = model.handle.peek();
      const current = () => {
        const now = model.data.owner.peek();
        return model.handle.peek() === handle && now.state === "connected" && now.info.instance_id === instance;
      };
      working.current = true;
      update();
      try {
        const next = rows.slice();
        if (!(await addDraftImages(rows, current, file => uploadComposerImage(instance, thread, file), (index, result) => {
          next[index] = { ...next[index]!, result };
          save(key, next.slice());
        }))) return false;
        const sent = await model.sendAfterImageAdds(thread, instance, text, reserved);
        if (sent) save(key, []);
        return sent;
      } finally { working.current = false; update(); }
    },
  };
}

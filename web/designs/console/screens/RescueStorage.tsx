import { useEffect, useRef, useState } from "preact/hooks";
import type { RescueKind } from "../../../data/src";
import { formatBytes, type AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { KeyValue } from "../system/components/KeyValue";
import { Notice } from "../system/components/Notice";
import { Section } from "../system/components/Section";
import { WorkSheet } from "../system/components/WorkSheet";

export function RescueStorage({ model }: { model: AppModel }) {
  const t = model.t.value;
  const state = model.data.rescue.value;
  const connection = model.data.connection.value;
  const [selected, setSelected] = useState<RescueKind>();
  const [feedback, setFeedback] = useState("");
  const [deletion, setDeletion] = useState<string>();
  const pending = !!deletion && deletion !== state?.completed_delete;
  useEffect(() => { if (deletion && deletion === state?.completed_delete) setDeletion(undefined); }, [deletion, state?.completed_delete]);
  const opener = useRef<HTMLButtonElement>(null);
  const remove = async (kind: RescueKind) => {
    const request_id = crypto.randomUUID();
    setDeletion(request_id);
    setFeedback("");
    const result = await model.data.link.rescueAction({ action: "delete", kind, request_id });
    if (!result.ok) {
      setDeletion(undefined);
      setFeedback(result.error.message);
    }
  };
  useEffect(() => {
    if (connection === "open") void model.data.link.rescueAction({ action: "list" }).then(result => {
      if (!result.ok) setFeedback(result.error.message);
    });
  }, [connection, model]);
  const totals = state?.totals;
  const label = (kind: RescueKind) => t(kind === "export" ? "rescue.deleteHistory" : "rescue.deleteFolders");
  return <Section title={t("rescue.storage")}>
    {state?.storage_problem && <Notice tone="bad">{state.storage_problem}</Notice>}
    {feedback && <Notice tone="bad">{feedback}</Notice>}
    {pending && <div role="status">{t("rescue.deleting")}</div>}
    {totals && (["export", "folder"] as const).map(kind => {
      const { count, bytes } = kind === "export" ? totals.exports : totals.folders;
      return <div key={kind}>
        <KeyValue rows={[{ key: t(`rescue.${kind}`), value: t("rescue.countSize", { count, size: formatBytes(bytes) }) }]} />
        <Button variant="ghost" disabled={pending || !count} onClick={event => { opener.current = event.currentTarget; setSelected(kind); }}>{label(kind)}</Button>
      </div>;
    })}
    {selected && <WorkSheet open role="alertdialog" dismissOnOutside={false} title={label(selected)} close={{ label: t("core.cancel"), placement: "footer", focus: "initial" }} onClose={() => setSelected(undefined)} getReturnFocusTarget={() => opener.current} footerActions={<Button variant="warn" onClick={() => {
      void remove(selected);
      setSelected(undefined);
    }}>{label(selected)}</Button>}>
      <p>{t(selected === "export" ? "rescue.confirmHistory" : "rescue.confirmFolders")}</p>
    </WorkSheet>}
  </Section>;
}

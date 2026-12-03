import { useEffect, useRef, useState } from "preact/hooks";
import type { RescueKind, RescueRequest } from "../../../data/src";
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
  const [admitted, setAdmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const action = async (request: RescueRequest) => {
    setPending(true);
    setFeedback("");
    setAdmitted(false);
    const result = await model.data.link.rescueAction(request);
    setPending(false);
    if (!result.ok) setFeedback(result.error.message);
    else if (request.action === "delete") setAdmitted(true);
  };
  useEffect(() => {
    if (connection === "open") void action({ action: "list" });
  }, [connection, model]);
  const totals = state?.totals;
  const label = (kind: RescueKind) => t(kind === "export" ? "rescue.deleteHistory" : "rescue.deleteFolders");
  return <Section title={t("rescue.storage")}>
    {state?.storage_problem && <Notice tone="bad">{state.storage_problem}</Notice>}
    {feedback && <Notice tone="bad">{feedback}</Notice>}
    {admitted && !state?.storage_problem && <div role="status">{t("rescue.deleteAdmitted")}</div>}
    {totals && (["export", "folder"] as const).map(kind => {
      const { count, bytes } = kind === "export" ? totals.exports : totals.folders;
      return <div key={kind}>
        <KeyValue rows={[{ key: t(`rescue.${kind}`), value: t("rescue.countSize", { count, size: formatBytes(bytes) }) }]} />
        <Button variant="ghost" disabled={pending || !count} onClick={event => { opener.current = event.currentTarget; setSelected(kind); }}>{label(kind)}</Button>
      </div>;
    })}
    {selected && <WorkSheet open role="alertdialog" dismissOnOutside={false} title={label(selected)} close={{ label: t("core.cancel"), placement: "footer", focus: "initial" }} onClose={() => setSelected(undefined)} getReturnFocusTarget={() => opener.current} footerActions={<Button variant="warn" onClick={() => {
      void action({ action: "delete", kind: selected });
      setSelected(undefined);
    }}>{label(selected)}</Button>}>
      <p>{t(selected === "export" ? "rescue.confirmHistory" : "rescue.confirmFolders")}</p>
    </WorkSheet>}
  </Section>;
}

import { useEffect, useRef, useState } from "preact/hooks";
import type { RescueEntry } from "../../../data/src";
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
  const [selected, setSelected] = useState<RescueEntry>();
  const [notSent, setNotSent] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (connection === "open") setNotSent(!model.data.link.rescueAction({ action: "list" }));
  }, [connection, model]);
  const entries = state?.entries;
  const groups = (["export", "folder"] as const).map(kind => ({ kind, rows: entries?.filter(entry => entry.kind === kind) ?? [] }));
  return <Section title={t("rescue.storage")}>
    {state?.storage_problem && <Notice tone="bad">{state.storage_problem}</Notice>}
    {notSent && <Notice tone="bad">{t("core.notSent")}</Notice>}
    {entries && groups.map(({ kind, rows }) => <div key={kind}>
      <KeyValue rows={[{ key: t(`rescue.${kind}`), value: t("rescue.countSize", { count: rows.length, size: formatBytes(rows.reduce((sum, row) => sum + row.bytes, 0)) }) }]} />
      {rows.map(row => <KeyValue key={row.name} rows={[{ key: row.name, value: <>
        {formatBytes(row.bytes)} <Button variant="ghost" onClick={event => { opener.current = event.currentTarget; setSelected(row); }}>{t("rescue.delete")}</Button>
      </> }]} />)}
    </div>)}
    {selected && <WorkSheet open role="alertdialog" dismissOnOutside={false} title={t("rescue.delete")} close={{ label: t("core.cancel"), placement: "footer", focus: "initial" }} onClose={() => setSelected(undefined)} getReturnFocusTarget={() => opener.current} footerActions={<Button variant="warn" onClick={() => {
      setNotSent(!model.data.link.rescueAction({ action: "delete", kind: selected.kind, name: selected.name }));
      setSelected(undefined);
    }}>{t("rescue.delete")}</Button>}>
      <p>{t("rescue.deleteConfirm", { name: selected.name })}</p>
    </WorkSheet>}
  </Section>;
}

import { useRef, useState } from "preact/hooks";
import type { OwnerView } from "../../../data/src/store";
import type { AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { LocationPath } from "../system/components/LocationPath";
import { Section } from "../system/components/Section";
import { SettingRow } from "../system/components/SettingRow";

interface Row { settingId: string; label: string }
export function SettingsLocations({ model, config, data }: { model: AppModel; config: Row; data: Row }) {
  const t = model.t.value;
  const owner = model.data.owner.value;
  const locations = owner.state === "connected" ? owner.info.locations : undefined;
  return <Section title={t("set.locations")}>
    <LocationRow model={model} row={config} owner={owner} kind="configuration" path={locations?.config_path} />
    <LocationRow model={model} row={data} owner={owner} kind="data" path={locations?.data_dir} />
  </Section>;
}

function LocationRow({ model, row, owner, kind, path }: { model: AppModel; row: Row; owner: OwnerView; kind: "configuration" | "data"; path?: string | null }) {
  const t = model.t.value;
  const [feedback, setFeedback] = useState<{ owner: OwnerView; message: string }>();
  const revealPending = useRef(false);
  const message = feedback?.owner === owner ? feedback.message : "";
  const instance = owner.state === "connected" ? owner.info.instance_id : null;
  const epoch = owner.state === "connected" ? owner.info.operation_epoch : null;
  const local = model.data.localReveal.value && instance && epoch;
  return <SettingRow {...row} control={path ? <LocationPath key={path} path={path}>
    <Button variant="ghost" onClick={() => {
      if (model.data.owner.peek() !== owner) return;
      void navigator.clipboard.writeText(path).then(() => setFeedback({ owner, message: t("set.locationsCopied") }), () => setFeedback({ owner, message: t("output.copyFailed") }));
    }}>{t("set.locationsCopy")}</Button>
    {local && <Button variant="ghost" onClick={() => {
      if (revealPending.current || model.data.owner.peek() !== owner || !model.data.localReveal.peek()) return;
      revealPending.current = true;
      setFeedback(undefined);
      void fetch("/location-reveal", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instance, epoch, kind }),
      }).then(response => response.status === 204, () => false).then(ok => {
        revealPending.current = false;
        setFeedback({ owner, message: t(ok ? "set.locationsRevealed" : "set.locationsRevealFailed") });
      });
    }}>{t("set.locationsReveal")}</Button>}
    <span role="status">{message}</span>
  </LocationPath> : <span>{t("common.notReported")}</span>} />;
}

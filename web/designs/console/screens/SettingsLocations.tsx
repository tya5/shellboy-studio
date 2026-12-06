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
  const revealPending = useRef<{ owner: OwnerView }>();
  const message = feedback?.owner === owner ? feedback.message : "";
  const instance = owner.state === "connected" ? owner.info.instance_id : null;
  const epoch = owner.state === "connected" ? owner.info.operation_epoch : null;
  const local = model.data.localReveal.value && instance && epoch;
  return <SettingRow {...row} control={path ? <LocationPath key={path} path={path}>
    <Button variant="ghost" onClick={() => {
      if (model.data.owner.peek() !== owner) return;
      const reportCopy = (ok: boolean) => {
        if (model.data.owner.peek() === owner) setFeedback({ owner, message: t(ok ? "set.locationsCopied" : "output.copyFailed") });
      };
      void navigator.clipboard.writeText(path).then(() => reportCopy(true), () => reportCopy(false));
    }}>{t("set.locationsCopy")}</Button>
    {local && <Button variant="ghost" onClick={() => {
      if (revealPending.current?.owner === owner || model.data.owner.peek() !== owner || !model.data.localReveal.peek()) return;
      const attempt = { owner };
      revealPending.current = attempt;
      setFeedback(undefined);
      void fetch("/location-reveal", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instance, epoch, kind }),
      }).then(response => response.status === 204, () => false).then(ok => {
        if (revealPending.current !== attempt) return;
        revealPending.current = undefined;
        if (model.data.owner.peek() !== owner) return;
        setFeedback({ owner, message: t(ok ? "set.locationsRevealed" : "set.locationsRevealFailed") });
      });
    }}>{t("set.locationsReveal")}</Button>}
    <span role="status">{message}</span>
  </LocationPath> : <span>{t(owner.state !== "connected" ? "common.notReadable" : owner.info.locations ? "common.notReported" : "common.loading")}</span>} />;
}

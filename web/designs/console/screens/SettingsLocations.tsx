import { useRef, useState } from "preact/hooks";
import type { OwnerLocations } from "../../../data/src/protocol";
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
  const locations = model.data.ownerLocations.value;
  return <Section title={t("set.locations")}>
    <LocationRow model={model} row={config} owner={owner} locations={locations} kind="configuration" path={locations?.config_path} />
    <LocationRow model={model} row={data} owner={owner} locations={locations} kind="data" path={locations?.data_dir} />
  </Section>;
}

function LocationRow({ model, row, owner, locations, kind, path }: { model: AppModel; row: Row; owner: OwnerView; locations?: OwnerLocations; kind: "configuration" | "data"; path?: string | null }) {
  const t = model.t.value;
  const [feedback, setFeedback] = useState<{ owner: OwnerView; locations?: OwnerLocations; message: string }>();
  const revealPending = useRef<{ owner: OwnerView; locations?: OwnerLocations }>();
  const message = feedback?.owner === owner && feedback.locations === locations ? feedback.message : "";
  const instance = owner.state === "connected" ? owner.info.instance_id : null;
  const epoch = owner.state === "connected" ? owner.info.operation_epoch : null;
  const current = () => model.data.owner.peek() === owner && model.data.ownerLocations.peek() === locations;
  const local = model.data.localReveal.value && instance && epoch;
  return <SettingRow {...row} control={path ? <LocationPath key={path} path={path}>
    <Button variant="ghost" onClick={() => {
      if (!current()) return;
      const reportCopy = (ok: boolean) => {
        if (current()) setFeedback({ owner, locations, message: t(ok ? "set.locationsCopied" : "output.copyFailed") });
      };
      void navigator.clipboard.writeText(path).then(() => reportCopy(true), () => reportCopy(false));
    }}>{t("set.locationsCopy")}</Button>
    {local && <Button variant="ghost" onClick={() => {
      if ((revealPending.current?.owner === owner && revealPending.current.locations === locations) || !current() || !model.data.localReveal.peek()) return;
      const attempt = { owner, locations };
      revealPending.current = attempt;
      setFeedback(undefined);
      void fetch("/location-reveal", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instance, epoch, kind }),
      }).then(response => response.status === 204, () => false).then(ok => {
        if (revealPending.current !== attempt) return;
        revealPending.current = undefined;
        if (!current()) return;
        setFeedback({ owner, locations, message: t(ok ? "set.locationsRevealed" : "set.locationsRevealFailed") });
      });
    }}>{t("set.locationsReveal")}</Button>}
    <span role="status">{message}</span>
  </LocationPath> : <span>{t(owner.state !== "connected" ? "common.notReadable" : locations ? "common.notReported" : "common.loading")}</span>} />;
}

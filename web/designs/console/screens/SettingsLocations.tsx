import { useRef, useState } from "preact/hooks";
import type { OwnerLocations } from "../../../data/src/protocol";
import type { OwnerView } from "../../../data/src/store";
import type { AppModel } from "../../../ui-core/src";
import { SUBJECT_READY } from "../../../ui-core/src/accepted-page";

import { Section } from "../system/section/Section";
import type { PropertyRowSpec } from "../system/section/spec";
import { ownerScope, peekOwnerScope, scopeInfo } from "../../../ui-core/src/owner-connection";

interface Row { settingId: string; label: string }
export function SettingsLocations({ model, config, data }: { model: AppModel; config: Row; data: Row }) {
  const t = model.t.value;
  const owner = ownerScope(model.data);
  const locations = model.data.ownerLocations.value;
  const configRow = useLocationRow({ model, row: config, owner, locations, kind: "configuration", path: locations?.config_path });
  const dataRow = useLocationRow({ model, row: data, owner, locations, kind: "data", path: locations?.data_dir });
  return <Section t={t} subject="settings-locations" spec={{ title: t("set.locations"), state: SUBJECT_READY, rows: [configRow, dataRow] }} />;
}

function useLocationRow({ model, row, owner, locations, kind, path }: { model: AppModel; row: Row; owner: OwnerView; locations?: OwnerLocations; kind: "configuration" | "data"; path?: string | null }): PropertyRowSpec {
  const t = model.t.value;
  const [feedback, setFeedback] = useState<{ owner: OwnerView; locations?: OwnerLocations; message: string }>();
  const revealPending = useRef<{ owner: OwnerView; locations?: OwnerLocations }>();
  const message = feedback?.owner === owner && feedback.locations === locations ? feedback.message : "";
  const info = scopeInfo(owner);
  const instance = info ? info.instance_id : null;
  const epoch = info ? info.operation_epoch : null;
  const current = () => peekOwnerScope(model.data) === owner && model.data.ownerLocations.peek() === locations;
  const local = model.data.localReveal.value && instance && epoch;
  const reveal = () => {
    if (!instance || !epoch) return;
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
  };
  return { family: "property", id: kind, ...row,
    value: path ? { kind: "path", path } : { kind: "scope", name: t(model.connection.value !== "connected" ? "common.notReadable" : locations ? "common.notReported" : "common.loading") },
    editor: path ? { kind: "location", path, current, reveal: local ? reveal : undefined } : undefined,
    feedback: message ? { kind: "status", message } : undefined,
  };
}

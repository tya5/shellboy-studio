import { catalogueChoices } from "../../../../../ui-core/src/model-picker";
import type { AppModel } from "../../../../../ui-core/src";
import { Button } from "../Button";
import { Icon } from "../Icon";
import { MonitorPopover } from "../MonitorPopover";
import { Notice } from "../Notice";
import { ConnectionModelList, modelLabel, type ConnectionModel } from "./ConnectionModelList";
import { EffortControl } from "./EffortControl";

type Details = ConnectionModel & { effort?: string | null };

/** The Conversation header's model and run-setting picker. */
export function ModelPicker({ model, details, onThreadSettings }: { model: AppModel; details: Details; onThreadSettings: () => void }) {
  const t = model.t.value;
  const picker = model.modelPicker.value;
  const canEdit = model.data.capabilities.value.includes("thread.settings");
  const disabled = picker.saving || !canEdit;
  const disabledReason = t(picker.saving ? "activity.actionPending" : "thread.readOnly");
  return <ModelPickerView t={t} picker={picker} details={details} disabled={disabled} disabledReason={disabledReason}
    onToggle={() => picker.open ? model.closeModelPicker() : model.openModelPicker()} onClose={() => model.closeModelPicker()}
    onSelect={choice => void model.selectPickerModel(choice)} onCommitId={(id, connection) => void model.commitPickerModelId(id, connection)}
    onEffort={effort => void model.selectPickerEffort(effort)} onThreadSettings={onThreadSettings} />;
}

/** Accepted catalog readback, independent of the owner-specific dispatch and wire shape. */
export function ModelPickerView({ t, picker, details, disabled, disabledReason, onToggle, onClose, onSelect, onCommitId, onEffort, onThreadSettings }: {
  t: AppModel["t"]["value"];
  picker: Pick<AppModel["modelPicker"]["value"], "open" | "qualified" | "configStatus" | "kinds" | "catalogue" | "loading" | "catalogErrors" | "error">;
  details: ConnectionModel & { effort?: string | null };
  disabled: boolean;
  disabledReason: string;
  onToggle(): void;
  onClose(): void;
  onSelect(choice: ConnectionModel): void;
  onCommitId(id: string, connection?: string): void;
  onEffort(effort: string): void;
  onThreadSettings(): void;
}) {
  const locked = disabled || !picker.qualified;
  const configReason = t(picker.configStatus === "pending" ? "common.loading" : "model.configUnavailable");
  const lockReason = disabled ? disabledReason : configReason;
  const selectedHttp = picker.kinds.get(details.connection) === "http";
  // HTTP and agent connections both take effort; an agent applies it through its own option.
  const takesEffort = picker.kinds.has(details.connection);
  const choices = catalogueChoices(picker.catalogue, picker.kinds);
  const effortText = details.effort || t("model.effort.default");
  return <MonitorPopover className="model-picker-anchor" triggerVariant="ghost" label={takesEffort ? `${modelLabel(details)} · ${effortText}` : modelLabel(details)}
    content={<><span class="model-picker-name" data-icon-label="">{modelLabel(details)}</span>{takesEffort && <span class="model-picker-effort" data-icon-label="">{effortText}</span>}<Icon role="composer.modelMenu" size="small" /></>}
    controlled={{ open: picker.open, toggle: onToggle, close: onClose, panelClass: "model-picker", panelLabel: t("model.change"), focusSearch: true }}>
      <p class="caption muted">{t("model.note")}</p>
      {picker.configStatus === "unavailable" && <Notice tone="bad">{configReason}</Notice>}
      <ConnectionModelList choices={choices} information={!picker.kinds.has(details.connection) ? details.connection : undefined} selected={details} searchLabel={t("model.search")} emptyLabel={picker.configStatus === "pending" || (picker.qualified && picker.loading) ? t("common.loading") : t(!locked && selectedHttp ? "model.emptyManual" : "model.empty")} disabled={locked} filterOnly={!disabled && !picker.qualified} disabledReason={lockReason} onSelect={onSelect}
        onCommitId={(id, connection) => { if (picker.kinds.get(connection ?? details.connection) === "http") onCommitId(id, connection); }} />
      {picker.catalogErrors.map((error, index) => <Notice key={index} tone="bad">{typeof error === "string" ? error : `${error.connection}: ${t(error.reason)}`}</Notice>)}
      {takesEffort && <EffortControl label={t("model.effort")} value={details.effort ?? ""} labels={{ default: t("model.effort.default"), low: "low", medium: "medium", high: "high", other: t("model.effort.other") }} disabled={locked} disabledReason={lockReason} explicitCommit onSelect={onEffort} onCommit={onEffort} />}
      <Button variant="ghost" onClick={() => { onClose(); onThreadSettings(); }}>{t("threadSettings.link")}</Button>
      {picker.error ? <Notice tone="bad">{picker.error}</Notice> : null}
  </MonitorPopover>;
}

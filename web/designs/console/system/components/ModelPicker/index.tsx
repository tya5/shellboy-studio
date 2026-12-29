import { refusalWords } from "../../../../../ui-core/src/refusal-words";
import type { AppModel, ConnectionKind } from "../../../../../ui-core/src";
import { Icon } from "../Icon";
import { MenuRow } from "../Menu";
import { MonitorPopover } from "../MonitorPopover";
import { Notice } from "../Notice";
import { ConnectionModelList, modelLabel, type ConnectionModel } from "./ConnectionModelList";
import { EffortRow } from "./EffortControl";

type Details = ConnectionModel & { effort?: string | null };

/** The Conversation header's model and run-setting picker. */
export function ModelPicker({ model, binding, details, onThreadSettings }: { model: AppModel; binding?: AppModel["binding"]["value"]; details: Details; onThreadSettings: () => void }) {
  const t = model.t.value;
  const picker = model.modelPicker.value;
  const disabled = picker.submitBlocked !== undefined;
  const disabledReason = picker.submitBlocked ? t(picker.submitBlocked) : "";
  return <ModelPickerView t={t} picker={picker} details={details} kind={model.config.connectionKind(details.connection)} disabled={disabled} disabledReason={disabledReason}
    onToggle={() => picker.open ? model.closeModelPicker() : model.openModelPicker(binding)} onClose={() => model.closeModelPicker()}
    onSelect={choice => void model.selectPickerModel(choice)} onCommitId={(id, connection) => void model.commitPickerModelId(id, connection)}
    onEffort={effort => void model.selectPickerEffort(effort)} onThreadSettings={onThreadSettings} />;
}

/** Accepted catalog readback, independent of the owner-specific dispatch and wire shape. */
export function ModelPickerView({ t, picker, details, kind, disabled, disabledReason, onToggle, onClose, onSelect, onCommitId, onEffort, onThreadSettings }: {
  t: AppModel["t"]["value"];
  picker: Pick<AppModel["modelPicker"]["value"], "open" | "qualified" | "configStatus" | "kinds" | "connections" | "error">;
  details: ConnectionModel & { effort?: string | null };
  /** The Thread connection's kind for the label: the last accepted read, kept over a lost owner. */
  kind: ConnectionKind | undefined;
  disabled: boolean;
  disabledReason: string;
  onToggle(): void;
  onClose(): void;
  onSelect(choice: ConnectionModel): void;
  onCommitId(id: string, connection?: string): void;
  onEffort(effort: string): void;
  onThreadSettings(): void;
}) {
  const locked = disabled || picker.configStatus === "unavailable";
  const configReason = t("model.configUnavailable");
  const unavailable = picker.configStatus === "unavailable";
  const lockReason = unavailable ? configReason : disabled ? disabledReason : undefined;
  // The list and the effort row act on the current owner's read only.
  const actingKind = picker.kinds.get(details.connection);
  // HTTP and agent connections both take effort; an agent applies it through its own option.
  const takesEffort = kind !== undefined;
  const effortText = details.effort || t("model.effort.default");
  return <MonitorPopover className="model-picker-anchor" triggerVariant="plain" label={takesEffort ? `${modelLabel(details)} · ${effortText}` : modelLabel(details)}
    content={<><span class="model-picker-name" data-icon-label="">{modelLabel(details)}</span>{takesEffort && <span class="model-picker-effort" data-icon-label="">{effortText}</span>}<Icon role="composer.modelMenu" size="small" /></>}
    open={picker.open} onToggle={onToggle} onClose={onClose} panelClass="model-picker" panelLabel={t("model.change")}>
      <ConnectionModelList t={t} list={{ purpose: "thread", connections: picker.connections, selected: details, selectedKind: actingKind, locked, catalogueUnavailable: unavailable }}
        canCommit={!locked} disabledReason={lockReason} onSelect={onSelect} onCommitId={onCommitId}
        pickerNotice={picker.error ? <Notice tone="bad">{picker.error.kind === "owner" ? refusalWords(t, "config.set", picker.error.error) : t(picker.error.kind === "changed" ? "config.targetExpired" : "model.submitSettingsUnavailable")}</Notice>
          : lockReason ? <Notice tone={unavailable ? "bad" : "wait"}>{lockReason}</Notice> : null} />
      <EffortRow label={t("model.effort.row")} value={details.effort ?? ""} labels={{ default: t("model.effort.default"), low: "low", medium: "medium", high: "high", other: t("model.effort.other") }} disabled={locked || !actingKind} disabledReason={lockReason} onSelect={onEffort} />
      <div class="model-picker-footer"><MenuRow icon="nav.settings" label={t("threadSettings.link")} onClick={() => { onClose(); onThreadSettings(); }} /></div>
  </MonitorPopover>;
}

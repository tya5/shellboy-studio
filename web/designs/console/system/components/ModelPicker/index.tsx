import type { AppModel } from "../../../../../ui-core/src";
import { Button } from "../Button";
import { Icon } from "../Icon";
import { MonitorPopover } from "../MonitorPopover";
import { Notice } from "../Notice";
import { ConnectionModelList, modelLabel, type ConnectionModel } from "./ConnectionModelList";
import { EffortControl } from "./EffortControl";

type Details = NonNullable<AppModel["details"]["value"]>;

/** The Conversation header's model and run-setting picker. */
export function ModelPicker({ model, details, onThreadSettings }: { model: AppModel; details: Details; onThreadSettings: () => void }) {
  const t = model.t.value;
  const picker = model.modelPicker.value;
  const canEdit = model.data.capabilities.value.includes("thread.settings");
  const disabled = picker.saving || !canEdit;
  const disabledReason = t(picker.saving ? "activity.actionPending" : "thread.readOnly");
  return <ModelPickerView t={t} picker={picker} details={details} agents={model.pickerAgents} disabled={disabled} disabledReason={disabledReason}
    onToggle={() => picker.open ? model.closeModelPicker() : model.openModelPicker()} onClose={() => model.closeModelPicker()}
    onSelect={choice => void model.selectPickerModel(choice)} onCommitId={(id, connection) => void model.commitPickerModelId(id, connection)}
    onEffort={effort => void model.selectPickerEffort(effort)} onThreadSettings={onThreadSettings} />;
}

type AgentCatalog = ReadonlyMap<string, readonly string[]>;

/** Accepted catalog readback, independent of the owner-specific dispatch and wire shape. */
export function ModelPickerView({ t, picker, details, agents, disabled, disabledReason, onToggle, onClose, onSelect, onCommitId, onEffort, onThreadSettings }: {
  t: AppModel["t"]["value"];
  picker: Pick<AppModel["modelPicker"]["value"], "open" | "models" | "loading" | "catalogErrors" | "error">;
  details: ConnectionModel & { effort?: string | null };
  agents?: AgentCatalog;
  disabled: boolean;
  disabledReason: string;
  onToggle(): void;
  onClose(): void;
  onSelect(choice: ConnectionModel): void;
  onCommitId(id: string, connection?: string): void;
  onEffort(effort: string): void;
  onThreadSettings(): void;
}) {
  const selectedAgent = agents?.has(details.connection) === true;
  const choices: ConnectionModel[] = picker.models.filter(row => !agents?.has(row.connection));
  if (agents) for (const [connection, models] of agents) {
    for (const model of models.length ? models : [""]) choices.push({ connection, model });
  }
  if (!selectedAgent && !choices.some(row => row.connection === details.connection && row.model === details.model)) choices.unshift(details);
  const effortText = details.effort || t("model.effort.default");
  return <MonitorPopover className="model-picker-anchor" triggerVariant="ghost" label={selectedAgent ? modelLabel(details) : `${modelLabel(details)} · ${effortText}`}
    content={<><span class="model-picker-name" data-icon-label="">{modelLabel(details)}</span>{!selectedAgent && <span class="model-picker-effort" data-icon-label="">{effortText}</span>}<Icon role="composer.modelMenu" size="small" /></>}
    controlled={{ open: picker.open, toggle: onToggle, close: onClose, panelClass: "model-picker", panelLabel: t("model.change"), focusSearch: true }}>
      <p class="caption muted">{t("model.note")}</p>
      <ConnectionModelList choices={choices} selected={details} searchLabel={t("model.search")} emptyLabel={picker.loading ? t("common.loading") : t("model.empty")} disabled={disabled} disabledReason={disabledReason} onSelect={onSelect}
        onCommitId={(id, connection) => { if (!agents?.has(connection ?? details.connection)) onCommitId(id, connection); }} />
      {picker.catalogErrors.map((error, index) => <Notice key={index} tone="bad">{error}</Notice>)}
      {!selectedAgent && <EffortControl label={t("model.effort")} value={details.effort ?? ""} labels={{ default: t("model.effort.default"), low: "low", medium: "medium", high: "high", other: t("model.effort.other") }} disabled={disabled} disabledReason={disabledReason} explicitCommit onSelect={onEffort} onCommit={onEffort} />}
      <Button variant="ghost" onClick={() => { onClose(); onThreadSettings(); }}>{t("threadSettings.link")}</Button>
      {picker.error ? <Notice tone="bad">{picker.error}</Notice> : null}
  </MonitorPopover>;
}

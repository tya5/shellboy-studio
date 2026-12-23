import { Button } from "../Button";

export function Switch({ label, stateLabel, checked, disabled, disabledReason, blockedBy, describedBy, hideStateLabel, onChange }: {
  label: string; stateLabel: string; checked: boolean; disabled?: boolean; disabledReason?: string; blockedBy?: string; describedBy?: string; hideStateLabel?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return <Button type="button" class="setting-switch" role="switch" aria-label={label} aria-checked={checked}
    aria-describedby={describedBy} disabled={disabled} blockedBy={blockedBy} reasonSlot disabledReason={disabledReason ?? ""} onClick={() => onChange(!checked)}>
    <span class="setting-switch-track" aria-hidden="true" />
    {!hideStateLabel && <span aria-hidden="true">{stateLabel}</span>}
  </Button>;
}

import { Button } from "../Button";

export function Switch({ label, stateLabel, checked, disabled, disabledReason, busy, blockedBy, describedBy, hideStateLabel, onChange }: {
  label: string; stateLabel: string; checked: boolean; disabled?: boolean; disabledReason?: string; busy?: string | undefined;
  /** The ID of what blocks it, named instead of a reason: the status bar's connection status (Studio issue 603). */
  blockedBy?: string; describedBy?: string; hideStateLabel?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return <Button type="button" class="setting-switch" role="switch" aria-label={label} aria-checked={checked}
    aria-describedby={describedBy} disabled={disabled} busy={busy} blockedBy={blockedBy} reasonSlot disabledReason={disabledReason ?? ""} onClick={() => onChange(!checked)}>
    <span class="setting-switch-track" aria-hidden="true" />
    {!hideStateLabel && <span aria-hidden="true">{stateLabel}</span>}
  </Button>;
}

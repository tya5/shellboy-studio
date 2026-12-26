import { Button } from "../Button";
import type { ControlState } from "../../connection-status";

export function Switch({ label, stateLabel, checked, state, reason, describedBy, hideStateLabel, onChange }: {
  label: string; stateLabel: string; checked: boolean;
  /** What it can do now; a lost connection names the status bar's connection status (Studio issues 603, 624). */
  state?: ControlState; reason?: string | undefined; describedBy?: string; hideStateLabel?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return <Button variant="outline" type="button" class="setting-switch" role="switch" aria-label={label} aria-checked={checked}
    aria-describedby={describedBy} state={state} reasonSlot reason={reason} onClick={() => onChange(!checked)}>
    <span class="setting-switch-track" aria-hidden="true" />
    {!hideStateLabel && <span aria-hidden="true">{stateLabel}</span>}
  </Button>;
}

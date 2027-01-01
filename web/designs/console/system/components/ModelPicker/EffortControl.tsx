import { isImeKeydown } from "../../../../../ui-core/src";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { PickerChoice } from "./PickerChoice";
import type { ControlState } from "../../connection-status";
import { ButtonGroup } from "../ButtonGroup";
import { Field } from "../Field";
import { useFloatingSurface } from "../OverlayHost";

const PRESETS = ["", "low", "medium", "high"] as const;
type Labels = { default: string; low: string; medium: string; high: string; other: string };
const isPreset = (value: string) => PRESETS.includes(value as typeof PRESETS[number]);
const presetLabels = (labels: Labels) => [labels.default, labels.low, labels.medium, labels.high];

/** The Settings effort control: Other adds a field below the presets. Unknown values remain free text. */
export function EffortControl({ value, label, labels, state, reset, onSelect, onCommit }: {
  value: string; label: string; labels: Labels;
  /** Its own save runs: the segments only dim and the field holds (Studio issue 624). */
  state?: ControlState | undefined; reset?: object; onSelect: (value: string) => void; onCommit?: (value: string) => void;
}) {
  const customValue = !isPreset(value);
  const [custom, setCustom] = useState(customValue ? value : "");
  const [otherMode, setOtherMode] = useState(customValue);
  useEffect(() => { if (customValue) { setCustom(value); setOtherMode(true); } else { setCustom(""); setOtherMode(false); } }, [value, reset]);
  const otherSelected = otherMode || customValue;
  return <><ButtonGroup label={label}>{PRESETS.map((preset, index) => <PickerChoice framed key={preset || "default"} label={presetLabels(labels)[index]!} state={state} pressed={value === preset && !otherSelected} onClick={() => { setCustom(""); setOtherMode(false); onSelect(preset); }} />)}<PickerChoice framed label={labels.other} state={state} pressed={otherSelected} onClick={() => { if (customValue) return; setOtherMode(true); }} /></ButtonGroup>{otherSelected ? <Field ariaLabel={labels.other} placeholder={labels.other} value={custom} disabled={!!state && state.kind !== "ready"} onInput={event => setCustom(event.currentTarget.value)} onKeyDown={(event) => { if (!isImeKeydown(event) && event.key === "Enter" && custom) onCommit?.(custom); }} onBlur={() => { if (custom) onCommit?.(custom); }} /> : null}</>;
}

/** The Conversation picker's effort row: Other turns the segments into the field in the same slot. */
export function EffortRow({ value, label, labels, disabled, disabledReason, onSelect }: {
  value: string; label: string; labels: Labels; disabled: boolean; disabledReason?: string | undefined; onSelect: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const row = useRef<HTMLDivElement>(null);
  const editing = draft !== undefined;
  const custom = !isPreset(value);
  /** Leaving the field gives the focus to the Other segment only if the field had it. */
  const refocus = useRef(false);
  const leave = () => { refocus.current = !!row.current?.contains(document.activeElement); setDraft(undefined); };
  // Escape leaves the field first; the popup is the next layer.
  useFloatingSurface(editing, row.current, () => row.current, leave, () => null);
  useLayoutEffect(() => {
    if (editing) row.current?.querySelector("input")?.focus();
    else if (refocus.current) row.current?.querySelector<HTMLElement>("button:last-of-type")?.focus();
    refocus.current = false;
  }, [editing]);
  return <div class="model-picker-effort-row" ref={row}><span class="model-picker-effort-label">{label}</span>
    {editing ? <Field ariaLabel={`${label}: ${labels.other}`} placeholder={labels.other} value={draft} onInput={event => setDraft(event.currentTarget.value)} onKeyDown={event => {
      if (event.key !== "Enter" || isImeKeydown(event)) return;
      const next = draft.trim();
      if (next && !disabled) { leave(); onSelect(next); }
    }} /> : <ButtonGroup label={label}>
      {PRESETS.map((preset, index) => <PickerChoice key={preset || "default"} label={presetLabels(labels)[index]!} blocked={disabled} reason={disabledReason} pressed={value === preset} onClick={() => onSelect(preset)} />)}
      <PickerChoice label={custom ? value : labels.other} blocked={disabled} reason={disabledReason} pressed={custom} onClick={() => setDraft(custom ? value : "")} />
    </ButtonGroup>}
  </div>;
}

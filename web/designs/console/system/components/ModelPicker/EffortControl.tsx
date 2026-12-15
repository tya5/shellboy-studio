import { isImeKeydown } from "../../../../../ui-core/src";
import { useEffect, useState } from "preact/hooks";
import { Notice } from "../Notice";
import { PickerChoice } from "./PickerChoice";
import { ButtonGroup } from "../ButtonGroup";
import { Field } from "../Field";

const PRESETS = ["", "low", "medium", "high"] as const;

/** One effort control shared by Conversation and Settings; unknown values remain free text. */
export function EffortControl({ value, label, labels, disabled, disabledReason, reset, onSelect, onInput, onCommit, explicitCommit = false, revealOther = false, standalone = false }: {
  value: string; label: string; labels: { default: string; low: string; medium: string; high: string; other: string };
  disabled?: boolean; disabledReason?: string | undefined; explicitCommit?: boolean; revealOther?: boolean; standalone?: boolean; reset?: object; onSelect: (value: string) => void; onInput?: (value: string) => void; onCommit?: (value: string) => void;
}) {
  const customValue = !PRESETS.includes(value as typeof PRESETS[number]);
  const [custom, setCustom] = useState(customValue ? value : "");
  const [otherMode, setOtherMode] = useState(customValue);
  useEffect(() => { if (customValue) { setCustom(value); setOtherMode(true); } else { setCustom(""); setOtherMode(false); } }, [value, reset]);
  const otherSelected = otherMode || customValue;
  const labelsByValue = [labels.default, labels.low, labels.medium, labels.high];
  return <div class="stack">{standalone && disabled && disabledReason && <Notice tone="wait">{disabledReason}</Notice>}<ButtonGroup label={label}>{PRESETS.map((preset, index) => <PickerChoice framed key={preset || "default"} label={labelsByValue[index]!} blocked={!!disabled} reason={disabledReason} pressed={value === preset && !otherSelected} onClick={() => { setCustom(""); setOtherMode(false); onSelect(preset); }} />)}<PickerChoice framed label={labels.other} blocked={!!disabled} reason={disabledReason} pressed={otherSelected} onClick={() => { if (customValue) return; setOtherMode(true); }} /></ButtonGroup>{!revealOther || otherSelected ? <Field ariaLabel={disabled && disabledReason ? `${labels.other}: ${disabledReason}` : labels.other} placeholder={labels.other} value={custom} disabled={disabled} onInput={(event) => { setCustom(event.currentTarget.value); onInput?.(event.currentTarget.value); }} onKeyDown={(event) => { if (!isImeKeydown(event) && event.key === "Enter" && custom) onCommit?.(custom); }} onBlur={() => { if (!explicitCommit && custom) onCommit?.(custom); }} /> : null}</div>;
}

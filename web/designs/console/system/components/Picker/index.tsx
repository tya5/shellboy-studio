import { ownedScrollport } from '../../owned-scrollport';
import type { Translate } from "../../../../../ui-core/src/i18n";
import type { ComponentChildren, JSX } from 'preact';
import { Button } from '../Button';
import { Icon, type IconRole } from '../Icon';
import { WorkSheet } from '../WorkSheet';
import './style.css';
import { type ControlState, UNAVAILABLE } from "../../connection-status";

const keepTableFocusVisible: JSX.FocusEventHandler<HTMLDivElement> = event => {
  const target = event.target;
  const scrollport = event.currentTarget;
  if (!(target instanceof HTMLElement) || !target.closest("tbody")) return;
  const row = target.closest("tr");
  const top = scrollport.querySelector("thead")?.getBoundingClientRect().bottom;
  if (!row || top === undefined) return;
  const inset = top - scrollport.getBoundingClientRect().top - scrollport.clientTop;
  ownedScrollport('picker', scrollport)?.reveal(row, inset);
};

export function Picker({ t, title, cancel, chooseLabel, places, navigation, input, results, choice, onClose, onChoose, returnFocus, chooseDisabled, preview, committedReturn, table, onKeyDown, keyShortcuts }: {
  t: Translate; title: string; cancel?: { label: string; state?: ControlState | undefined } | undefined; chooseLabel: string;
  places?: ComponentChildren; navigation?: ComponentChildren; input?: ComponentChildren; results: ComponentChildren; choice: ComponentChildren;
  onClose: () => void; onChoose: () => void; returnFocus: () => HTMLElement | null; chooseDisabled?: boolean;
  preview?: { body: ComponentChildren; actions?: ComponentChildren };
  committedReturn?: boolean;
  table?: { controls?: ComponentChildren; onKeyDown?: JSX.KeyboardEventHandler<HTMLDivElement> };
  onKeyDown?: JSX.KeyboardEventHandler<HTMLDialogElement>; keyShortcuts?: string;
}) {
  return <WorkSheet t={t} title={title} open pickerLayout onKeyDown={onKeyDown} keyShortcuts={keyShortcuts} previewLayout={!!preview} committedReturn={committedReturn} close={{ placement: 'compact-footer', focus: preview ? { transition: 'preview' } : undefined, cancel }} onClose={onClose}
    getReturnFocusTarget={returnFocus} footerNote={preview ? undefined : choice}
    footerActions={preview ? preview.actions : <Button variant="primary" state={chooseDisabled ? UNAVAILABLE : undefined} onClick={onChoose}>{chooseLabel}</Button>}>
    {preview ? preview.body : <>{navigation}{input}<div data-picker-layout={places ? 'with-places' : ''}>{places}{table ? <div data-picker-table-column><div data-picker-table-controls>{table.controls}</div>
      <div data-picker-table-scroll onKeyDown={table.onKeyDown} onFocusIn={keepTableFocusVisible}>{results}</div></div> : <div>{results}</div>}</div></>}
  </WorkSheet>;
}

/** Picker selection is not Section navigation. A result can stage and separately activate. */
export function PickerOption({ title, icon, wrapTitle, selected, disabled, result, onSelect, onActivate }: {
  title: string; icon?: IconRole; wrapTitle?: boolean; selected?: boolean; disabled?: boolean;
  result?: boolean; onSelect(): void; onActivate?(): void;
}) {
  return <button type="button" class="picker-option" aria-current={selected || undefined} disabled={disabled}
    data-picker-result={result || undefined} data-wrap-title={wrapTitle || undefined}
    onClick={event => { if (!result || onActivate || event.detail < 2) onSelect(); }} onDblClick={onActivate}
    onKeyDown={event => {
      if (onActivate && event.key === "Enter" && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); onActivate(); }
    }}>
    {icon && <Icon role={icon} size="small" />}<span>{title}</span>
  </button>;
}

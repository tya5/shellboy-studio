import type { ComponentChildren, JSX } from 'preact';
import { Button } from '../Button';
import { WorkSheet } from '../WorkSheet';
import './style.css';

const keepTableFocusVisible: JSX.FocusEventHandler<HTMLDivElement> = event => {
  const target = event.target;
  const scrollport = event.currentTarget;
  if (!(target instanceof HTMLElement) || !target.closest("tbody")) return;
  const row = target.closest("tr")?.getBoundingClientRect();
  const top = scrollport.querySelector("thead")?.getBoundingClientRect().bottom;
  if (!row || top === undefined) return;
  const bottom = scrollport.getBoundingClientRect().bottom;
  if (row.top < top) scrollport.scrollTop += row.top - top;
  else if (row.bottom > bottom) scrollport.scrollTop += row.bottom - bottom;
};

export function Picker({ title, cancelLabel, chooseLabel, places, navigation, input, results, choice, onClose, onChoose, returnFocus, chooseDisabled, preview, ghostCancel, committedReturn, table, onKeyDown, keyShortcuts }: {
  title: string; cancelLabel: string; chooseLabel: string;
  places?: ComponentChildren; navigation?: ComponentChildren; input?: ComponentChildren; results: ComponentChildren; choice: ComponentChildren;
  onClose: () => void; onChoose: () => void; returnFocus: () => HTMLElement | null; chooseDisabled?: boolean;
  preview?: { body: ComponentChildren; actions?: ComponentChildren };
  ghostCancel?: boolean; committedReturn?: boolean;
  table?: { controls?: ComponentChildren; onKeyDown?: JSX.KeyboardEventHandler<HTMLDivElement> };
  onKeyDown?: JSX.KeyboardEventHandler<HTMLDialogElement>; keyShortcuts?: string;
}) {
  return <WorkSheet title={title} open pickerLayout onKeyDown={onKeyDown} keyShortcuts={keyShortcuts} previewLayout={!!preview} committedReturn={committedReturn} close={{ label: cancelLabel, placement: 'compact-footer', variant: ghostCancel ? 'ghost' : undefined, focus: preview ? { transition: 'preview' } : undefined }} onClose={onClose}
    getReturnFocusTarget={returnFocus} footerNote={preview ? undefined : choice}
    footerActions={preview ? preview.actions : <Button variant="primary" disabled={chooseDisabled} onClick={onChoose}>{chooseLabel}</Button>}>
    {preview ? preview.body : <>{navigation}{input}<div data-picker-layout={places ? 'with-places' : ''}>{places}{table ? <div data-picker-table-column><div data-picker-table-controls>{table.controls}</div>
      <div data-picker-table-scroll onKeyDown={table.onKeyDown} onFocusIn={keepTableFocusVisible}>{results}</div></div> : <div>{results}</div>}</div></>}
  </WorkSheet>;
}

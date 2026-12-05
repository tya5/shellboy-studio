import type { ComponentChildren } from 'preact';
import { Button } from '../Button';
import { WorkSheet } from '../WorkSheet';
import './style.css';

export function Picker({ title, cancelLabel, chooseLabel, places, navigation, input, results, choice, onClose, onChoose, returnFocus, chooseDisabled, preview, ghostCancel, committedReturn }: {
  title: string; cancelLabel: string; chooseLabel: string;
  places?: ComponentChildren; navigation?: ComponentChildren; input?: ComponentChildren; results: ComponentChildren; choice: ComponentChildren;
  onClose: () => void; onChoose: () => void; returnFocus: () => HTMLElement | null; chooseDisabled?: boolean;
  preview?: { body: ComponentChildren; actions?: ComponentChildren };
  ghostCancel?: boolean; committedReturn?: boolean;
}) {
  return <WorkSheet title={title} open pickerLayout previewLayout={!!preview} committedReturn={committedReturn} close={{ label: cancelLabel, placement: 'compact-footer', variant: ghostCancel ? 'ghost' : undefined, focus: preview ? { transition: 'preview' } : undefined }} onClose={onClose}
    getReturnFocusTarget={returnFocus} footerNote={preview ? undefined : choice}
    footerActions={preview ? preview.actions : <Button variant="primary" disabled={chooseDisabled} onClick={onChoose}>{chooseLabel}</Button>}>
    {preview ? preview.body : <>{navigation}{input}<div data-picker-layout={places ? 'with-places' : ''}>{places}<div>{results}</div></div></>}
  </WorkSheet>;
}

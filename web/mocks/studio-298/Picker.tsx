import type { ComponentChildren } from 'preact';
import { Button } from '../../designs/console/system/components/Button';
import { WorkSheet } from '../../designs/console/system/components/WorkSheet';
import './picker-layout.css';

export function Picker({ title, cancelLabel, chooseLabel, places, navigation, input, results, choice, onClose, onChoose, returnFocus, chooseDisabled }: {
  title: string; cancelLabel: string; chooseLabel: string;
  places?: ComponentChildren; navigation?: ComponentChildren; input?: ComponentChildren; results: ComponentChildren; choice: ComponentChildren;
  onClose: () => void; onChoose: () => void; returnFocus: () => HTMLElement | null; chooseDisabled?: boolean;
}) {
  return <WorkSheet title={title} open pickerLayout close={{ label: cancelLabel, placement: 'compact-footer' }} onClose={onClose}
    getReturnFocusTarget={returnFocus} footerNote={choice}
    footerActions={<Button variant="primary" disabled={chooseDisabled} onClick={onChoose}>{chooseLabel}</Button>}>
    {navigation}{input}
    <div data-picker-layout={places ? 'with-places' : ''}>{places}<div>{results}</div></div>
  </WorkSheet>;
}

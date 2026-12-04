import { useId, useRef, useState } from 'preact/hooks';
import type { Ref } from 'preact';
import { Button } from '../../designs/console/system/components/Button';
import { Icon } from '../../designs/console/system/components/Icon';
import { isMenuOpenKey, Menu } from '../../designs/console/system/components/Menu';
import { Tooltip } from '../../designs/console/system/components/Tooltip';
import { PathPicker } from './PathPicker';

export function AttachmentSources({ label, disabled, buttonRef, openDevice, onPath }: { label: string; disabled: boolean; buttonRef: Ref<HTMLButtonElement>; openDevice: () => void; onPath: (path: string) => void }) {
  const params = new URLSearchParams(location.search);
  const lang = params.get('lang') === 'ja' ? 'ja' : 'en';
  const copy = lang === 'ja' ? {
    device: 'この端末から', core: 'Core のマシンから', unavailable: 'Core は別のパソコンにあります', attach: 'パスで添付',
  } : { device: 'From this device', core: 'From the Core machine', unavailable: 'Core is on another computer', attach: 'Attach by path' };
  const id = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<'pointer' | 'keyboard'>();
  const [browse, setBrowse] = useState(false);
  const returnFocus = () => opener.current;
  const close = () => setBrowse(false);
  const remote = params.has('remote');
  return <>
    <Tooltip label={label}><Button icon buttonRef={node => { opener.current = node; if (typeof buttonRef === 'function') buttonRef(node); else if (buttonRef) buttonRef.current = node; }} label={label} variant="ghost" disabled={disabled}
      id={`${id}-trigger`} aria-haspopup="menu" aria-expanded={!!menu} aria-controls={id}
      onClick={() => setMenu(menu ? undefined : 'pointer')} onKeyDown={event => {
        if (!isMenuOpenKey(event.key)) return;
        event.preventDefault(); setMenu('keyboard');
      }}><Icon role="composer.addAttachment" /></Button></Tooltip>
    <Menu open={!!menu} openMethod={menu} anchor={opener.current} id={id} labelledBy={`${id}-trigger`} onClose={() => setMenu(undefined)} entries={[
      { key: 'device', label: copy.device, icon: 'artifact.image', onSelect: openDevice },
      { key: 'core', label: copy.core, icon: 'thread.directory', unavailableReason: remote ? copy.unavailable : undefined, onSelect: () => setBrowse(true) },
    ]} />
    {browse ? <PathPicker kind="file" lang={lang} initial="" onChoose={onPath} onClose={close} returnFocus={returnFocus} chooseLabel={copy.attach} /> : null}
  </>;
}

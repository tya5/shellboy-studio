import { createPortal } from 'preact/compat';
import { useId, useRef, useState } from 'preact/hooks';
import type { Ref } from 'preact';
import { Button } from '../../designs/console/system/components/Button';
import { Icon } from '../../designs/console/system/components/Icon';
import { isMenuOpenKey, Menu } from '../../designs/console/system/components/Menu';
import { Notice } from '../../designs/console/system/components/Notice';
import { Tooltip } from '../../designs/console/system/components/Tooltip';
import { WorkSheet } from '../../designs/console/system/components/WorkSheet';
import { PathPicker } from './PathPicker';

export function AttachmentSources({ label, disabled, buttonRef, openDevice }: { label: string; disabled: boolean; buttonRef: Ref<HTMLButtonElement>; openDevice: () => void }) {
  const params = new URLSearchParams(location.search);
  const lang = params.get('lang') === 'ja' ? 'ja' : 'en';
  const copy = lang === 'ja' ? {
    device: 'この端末から', core: 'Core のマシンから', unavailable: 'オーナーが別のマシンにいるため参照できません。', close: '閉じる', attach: 'パスで添付', attached: 'パスで添付（コピーなし）',
  } : { device: 'From this device', core: 'From the Core machine', unavailable: 'Browsing unavailable: the owner is on another machine.', close: 'Close', attach: 'Attach by path', attached: 'Attached by path (no copy)' };
  const id = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<'pointer' | 'keyboard'>();
  const [browse, setBrowse] = useState(false);
  const [path, setPath] = useState<string>();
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
      { key: 'core', label: copy.core, icon: 'thread.directory', onSelect: () => setBrowse(true) },
    ]} />
    {browse ? (remote
      ? <WorkSheet title={copy.core} open close={{ label: copy.close, placement: 'compact-footer' }} onClose={close} getReturnFocusTarget={returnFocus}><p>{copy.unavailable}</p></WorkSheet>
      : <PathPicker kind="file" lang={lang} initial="" onChoose={setPath} onClose={close} returnFocus={returnFocus} chooseLabel={copy.attach} />) : null}
    {path ? createPortal(<Notice>{copy.attached}: <code>{path}</code></Notice>, opener.current?.closest('.dock') ?? document.body) : null}
  </>;
}

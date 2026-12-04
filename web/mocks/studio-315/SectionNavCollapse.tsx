import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '../../designs/console/system/components/Button';
import { Icon } from '../../designs/console/system/components/Icon';
import { WorkSheet } from '../../designs/console/system/components/WorkSheet';

export const enabled = () => document.documentElement.dataset.variant === 'sections';
const phone = '(max-width:899px)';
export function SectionNavCollapse({ title, view, children }: { title:string; view:string; children:ComponentChildren }) {
  const key = `studio-315.section-nav.${view}`;
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(key)==='collapsed');
  const [narrow, setNarrow] = useState(() => matchMedia(phone).matches);
  const [sheet, setSheet] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const ja = document.documentElement.lang === 'ja';
  useEffect(() => {
    const media = matchMedia(phone);
    const change = () => { setNarrow(media.matches); setSheet(false); };
    media.addEventListener('change',change);
    return () => media.removeEventListener('change',change);
  },[]);
  const open = narrow ? sheet : !collapsed;
  const toggle = () => {
    if (narrow) setSheet(!sheet);
    else {
      localStorage.setItem(key,collapsed ? 'expanded' : 'collapsed');
      setCollapsed(!collapsed);
    }
  };
  const label = ja ? open ? 'セクションを閉じる' : 'セクションを開く' : open ? 'Hide sections' : 'Show sections';
  return <div data-section-collapse={narrow ? 'phone' : collapsed ? 'collapsed' : 'expanded'}>
    <Button variant="ghost" icon={!narrow} label={label} buttonRef={opener} aria-expanded={open} aria-haspopup={narrow ? 'dialog' : undefined} onClick={toggle}>{narrow ? label : <Icon role={open ? "panel.back" : "group.expand"} />}</Button>
    {narrow ? <WorkSheet open={sheet} title={title} close={{label:ja?'閉じる':'Close'}} onClose={()=>setSheet(false)} getReturnFocusTarget={()=>opener.current}>
      <div data-section-sheet onClick={event=>{if ((event.target as Element).closest('a[href]')) setSheet(false);}}>{children}</div>
    </WorkSheet> : open ? children : null}
  </div>;
}

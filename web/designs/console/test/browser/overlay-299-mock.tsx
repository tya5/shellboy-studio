import { signal } from '@preact/signals-core';
import { render } from 'preact';
import { mount } from '../..';
import { DESIGNS } from '../../../registry';
import { fixtureModel, settle } from '../../../../ui-core/test/fixture';
import type { Prefs } from '../../../../ui-core/src';
import { WorkSheet } from '../../system/components/WorkSheet';

const lang = new URLSearchParams(location.search).get('lang') === 'ja' ? 'ja' : 'en';
document.documentElement.lang = lang;
const f = await fixtureModel({ route:'conversation', threadId:'lead', lang, capabilities:['thread.tags','thread.reparent','history.window'] });
const prefs = signal<Prefs>({ design:'console', theme:'console', lang, weights:{cached:0.1,output:5}, panelCollapsed:false });
mount(document.getElementById('app')!, { model:f.model, designs:DESIGNS, prefs, setPrefs:change=>{prefs.value={...prefs.value,...change};}, submitToken:async()=>true });
void settle(f.t,f.db);
const t = f.model.t.value;
Object.assign(window, { overlay299(action: 'rename' | 'tags' | 'parent', after: boolean) {
  const top = document.querySelector('.main > .top')!;
  const opener = [...top.querySelectorAll('button')].find(node=>node.getAttribute('aria-label')===t('thread.rowMenu'))!;
  opener.click();
  requestAnimationFrame(() => {
    const label = t(action==='rename'?'header.rename':action==='tags'?'sidebar.editTags':'org.move');
    const entries = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')];
    document.body.dataset.entries = entries.map(x=>x.innerText).join('|');
    const item = entries.find(x=>x.innerText.trim()===label) ?? entries.find(x=>action==='tags'? /edit tags|タグを編集/i.test(x.innerText):action==='parent'? /set parent|親.*設定/i.test(x.innerText):false);
    if (!item) throw Error(`No ${action}: ${document.body.dataset.entries}`);
    item.click();
    requestAnimationFrame(() => {
      if (after && action !== 'rename') {
        const alerts = document.querySelector('.main > .alerts')!;
        const editor = alerts.lastElementChild!;
        const heading = editor.querySelector('h2,h3')!;
        const title = heading.textContent!;
        const holder = document.createElement('div');
        document.body.append(holder);
        render(<WorkSheet open title={title} close={{label:t('common.close')}} onClose={()=>render(null,holder)} getReturnFocusTarget={()=>opener}><div data-editor-mock/></WorkSheet>, holder);
        const section = editor.querySelector('section')!;
        const body = document.querySelector('[data-editor-mock]')!;
        body.classList.add('stack');
        const hint = section.querySelector('.sect-title .caption');
        if (hint) body.append(hint);
        for (const child of [...section.children]) {
          if (!child.matches('.sect-head')) body.append(child);
        }
        editor.remove();
        document.querySelector<HTMLElement>('dialog:modal input')?.focus();
      }
      document.body.dataset.capture = `${action}-${after?'after':'before'}`;
    });
  });
} });
document.body.dataset.ready = 'true';

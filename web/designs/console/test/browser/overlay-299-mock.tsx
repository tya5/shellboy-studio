import { signal } from '@preact/signals-core';
import { render } from 'preact';
import { mount } from '../..';
import { DESIGNS } from '../../../registry';
import { fixtureModel, settle } from '../../../../ui-core/test/fixture';
import type { Prefs } from '../../../../ui-core/src';
import { WorkSheet } from '../../system/components/WorkSheet';

const lang = new URLSearchParams(location.search).get('lang') === 'ja' ? 'ja' : 'en';
document.documentElement.lang = lang;
const f = await fixtureModel({ route:'conversation', threadId:'lead', lang, capabilities:['thread.tags','thread.reparent','history.window','thread.settings'] });
const prefs = signal<Prefs>({ design:'console', theme:'console', lang, weights:{cached:0.1,output:5}, panelCollapsed:false });
mount(document.getElementById('app')!, { model:f.model, designs:DESIGNS, prefs, setPrefs:change=>{prefs.value={...prefs.value,...change};}, submitToken:async()=>true });
void settle(f.t,f.db);
const t = f.model.t.value;
function whenVisible<T extends HTMLElement>(find: () => T | undefined): Promise<T> {
  return new Promise(resolve => {
    const check = () => {
      const node = find();
      if (!node) return;
      observer.disconnect();
      resolve(node);
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    check();
  });
}

function visible(node: HTMLElement) {
  const { width, height, left, right, top, bottom } = node.getBoundingClientRect();
  return node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
    width > 0 && height > 0 && right > 0 && bottom > 0 && left < innerWidth && top < innerHeight;
}

const pickerMarker = 'shared Picker (#298)';
function showPickerPlaceholder(title: string, opener: HTMLElement) {
  const holder = document.createElement('div');
  document.body.append(holder);
  const dismiss = () => { render(null, holder); holder.remove(); };
  render(<WorkSheet open title={title} close={{label:t('thread.deleteCancel'), placement:'footer'}}
    onClose={dismiss} getReturnFocusTarget={()=>opener}><p data-picker-placeholder>{pickerMarker}</p></WorkSheet>, holder);
  return whenVisible(() => [...holder.querySelectorAll<HTMLElement>('dialog:modal [data-picker-placeholder]')]
    .find(node => node.textContent === pickerMarker && visible(node)));
}

Object.assign(window, { async overlay299(action: 'rename' | 'tags' | 'parent' | 'model', after: boolean) {
  delete document.body.dataset.capture;
  if (action === 'model') {
    const opener = await whenVisible(() => [...document.querySelectorAll<HTMLButtonElement>('.dock .model-picker-anchor > button')]
      .find(node => visible(node) && !node.disabled));
    opener.click();
    const panel = await whenVisible(() => [...document.querySelectorAll<HTMLElement>('.dock .model-picker[role=dialog]')]
      .find(node => node.getAttribute('aria-label') === t('model.change') && visible(node)));
    if (after) {
      f.model.closeModelPicker();
      await showPickerPlaceholder(t('model.change'), opener);
    } else if (!panel.querySelector('.model-picker-list')) {
      throw Error('Expected the product model results');
    }
    document.body.dataset.capture = `model-${after?'after':'before'}`;
    return;
  }
  const opener = await whenVisible(() => [...document.querySelectorAll<HTMLButtonElement>('.main > .top button')]
    .find(node => node.getAttribute('aria-label') === t('thread.rowMenu') && visible(node)));
  opener.click();
  const menuLabel = t(action === 'rename' ? 'header.rename' : action === 'tags' ? 'sidebar.editTags' : 'org.move');
  const item = await whenVisible(() => [...document.querySelectorAll<HTMLElement>('[role=menuitem]')]
    .find(node => node.innerText.trim() === menuLabel && visible(node)));
  item.click();

  const title = action === 'rename' ? menuLabel : action === 'tags' ? t('org.tag.title', { n: 1 }) :
    t('org.moveTitle', { title: f.model.selectedRow.peek()?.summary.title ?? '' });
  const fieldLabel = action === 'rename' ? title : t(action === 'tags' ? 'org.tag.add' : 'org.moveFilter');
  const findEditor = (modal: boolean) => [...document.querySelectorAll<HTMLElement>(modal ? 'dialog:modal' : '.main > .alerts section')]
    .find(node => {
      const name = modal ? document.getElementById(node.getAttribute('aria-labelledby') ?? '')?.textContent : node.getAttribute('aria-label');
      const field = node.querySelector<HTMLInputElement>(`input[aria-label="${CSS.escape(fieldLabel)}"]`);
      return name === title && visible(node) && !!field && visible(field);
    });
  if (after && action !== 'rename') {
    const section = await whenVisible(() => findEditor(false));
    if (action === 'parent') {
      const actions = f.model.threadActions.peek();
      actions.cancelMove(actions.move.peek());
      await showPickerPlaceholder(title, opener);
      document.body.dataset.capture = 'parent-after';
      return;
    } else {
      const holder = document.createElement('div');
      document.body.append(holder);
      const dismiss = () => { render(null, holder); holder.remove(); };
      render(<WorkSheet open title={title} close={{label:t('common.close')}} onClose={dismiss} getReturnFocusTarget={()=>opener}><div class="stack" data-editor-mock/></WorkSheet>, holder);
      const body = holder.querySelector('[data-editor-mock]')!;
      const hint = section.querySelector('.sect-title .caption');
      if (hint) body.append(hint);
      for (const child of [...section.children]) {
        if (!child.matches('.sect-head')) body.append(child);
      }
      section.remove();
    }
  }
  const editor = await whenVisible(() => findEditor(after || action === 'rename'));
  if (after && action !== 'rename') editor.querySelector('input')?.focus();
  document.body.dataset.capture = `${action}-${after?'after':'before'}`;
} });
document.body.dataset.ready = 'true';

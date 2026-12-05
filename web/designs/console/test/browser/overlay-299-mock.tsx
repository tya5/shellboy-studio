import { signal } from '@preact/signals-core';
import { render } from 'preact';
import { useState } from 'preact/hooks';
import { Picker } from '../../system/components/Picker';
import { Field } from '../../system/components/Field';
import { ListRow } from '../../system/components/ListRow';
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

function ParentMock({ title, close, choose, opener }: { title: string; close: () => void; choose: (id: string) => void; opener: HTMLElement }) {
  const [filter, setFilter] = useState('');
  const [choice, setChoice] = useState<string>();
  const options = [{ id: '', label: t('org.noParent') }, ...[...f.model.data.threadRows.value.values()]
    .filter(row => row.thread_id !== 'lead').map(row => ({ id: row.thread_id, label: row.title }))];
  const selected = options.find(option => option.id === choice);
  return <Picker title={title} cancelLabel={t('thread.deleteCancel')} chooseLabel={t('org.move')}
    onClose={close} onChoose={() => { if (selected) choose(selected.id); }} returnFocus={() => opener} chooseDisabled={!selected}
    choice={selected?.label} input={<Field ariaLabel={t('org.moveFilter')} placeholder={t('org.moveFilter')}
      value={filter} onInput={event => setFilter(event.currentTarget.value)} />}
    results={options.filter(option => option.label.toLowerCase().includes(filter.trim().toLowerCase())).map(option =>
      <ListRow key={option.id} id={option.id} title={option.label} pickerResult selected={choice === option.id}
        onSelect={() => setChoice(option.id)} />)} />;
}

Object.assign(window, { async overlay299(action: 'rename' | 'tags' | 'parent', after: boolean, externalInput = false) {
  const activate = (node: HTMLElement) => {
    if (!externalInput) { node.click(); return; }
    node.dataset.captureInput = '';
    return new Promise<void>(resolve => node.addEventListener('click', () => {
      delete node.dataset.captureInput;
      resolve();
    }, { once: true }));
  };
  const opener = await whenVisible(() => [...document.querySelectorAll<HTMLButtonElement>('.main > .top button')]
    .find(node => node.getAttribute('aria-label') === t('thread.rowMenu') && visible(node)));
  await activate(opener);
  const menuLabel = t(action === 'rename' ? 'header.rename' : action === 'tags' ? 'sidebar.editTags' : 'org.move');
  const item = await whenVisible(() => [...document.querySelectorAll<HTMLElement>('[role=menuitem]')]
    .find(node => node.innerText.trim() === menuLabel && visible(node)));
  await activate(item);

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
      const picking = actions.move.peek();
      if (picking.kind !== 'picking') throw Error('Expected the existing move picker state');
      const holder = document.createElement('div');
      document.body.append(holder);
      const dismiss = () => { render(null, holder); holder.remove(); };
      render(<ParentMock title={title} opener={opener}
        close={() => { actions.cancelMove(picking); dismiss(); }}
        choose={id => { actions.previewMove(picking, id); dismiss(); }} />, holder);
      await whenVisible(() => findEditor(true));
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
} });
Object.assign(window, { overlay299Text: {
  rename: [t('header.rename'), t('header.rename')],
  tags: [t('org.tag.title', { n: 1 }), t('org.tag.add')],
  parent: [t('org.moveTitle', { title: f.model.selectedRow.peek()?.summary.title ?? '' }), t('org.moveFilter')],
  chooseParent: t('org.move'),
  parentPreviewNote: t('org.previewNote'),
  parentConfirm: t('org.confirmMove'),
  moveStillUncommitted: () => f.model.threadActions.peek().move.peek().kind === 'preview' && !f.t.calls('thread.set').length,
} });

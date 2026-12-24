import { render } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { Button } from '../../designs/console/system/components/Button';
import { ChoiceExample } from './ChoiceExamples';
import { signal } from '@preact/signals-core';
import type { Prefs } from '../../ui-core/src';
import { fixtureModel, settle } from '../../ui-core/test/fixture';
import { mount } from '../../designs/console';
import { DESIGNS } from '../../designs/registry';
import { syntheticListing } from './listing';

const params = new URLSearchParams(location.search);
const lang = params.get('lang') === 'ja' ? 'ja' : 'en';
document.documentElement.lang = lang;
const { model, t, db } = await fixtureModel({ route: 'conversation', threadId: 'lead', lang, capabilities: ['history.window', 'thread.settings'], configure(db) {
  db.details.lead = { ...db.details.lead!, cwd: '/home/demo/projects', agents_path: '/home/demo/AGENTS.md' };
  db.threads.lead = { ...db.threads.lead!, cwd: '/home/demo/projects' };
} });
const send = t.send.bind(t);
t.send = frame => {
  const sent = send(frame);
  if (sent && frame.t === 'call') queueMicrotask(() => {
    if (frame.command === 'bridge.path_browse') {
      db.answered.add(frame.id);
      const args = frame.args as { path?: string; hidden?: boolean };
      const listing = syntheticListing(args.path, args.hidden);
      if (listing) t.ok(frame.id, listing);
      else t.ownerError(frame.id, 'invalid_argument', 'No eligible fixture path');
    } else if (frame.command === 'thread.set') {
      // The fixture never persists settings, even to the synthetic owner.
      db.answered.add(frame.id);
      t.ownerError(frame.id, 'invalid_state', 'The fixture does not save settings');
    }
    void settle(t, db);
  });
  return sent;
};
t.push({ t: 'hello', enrolled_owner: null, bridge_version: 'mock', path_browse: params.has('remote') ? 'remote_owner' : params.has('after') ? 'available' : undefined, owner: {
  state: 'connected', info: { protocol_version: 85, instance_id: 'mock', capabilities: ['history.window', 'thread.settings'] },
} });
model.setPanelTab('settings');
const prefs = signal<Prefs>({ design: 'console', theme: 'console', lang, weights: { cached: 0.1, output: 5 } });
const example = params.get('screen');
const root = document.getElementById('app')!;
if (example === 'parent' || example === 'model') render(<ExampleAdapter kind={example} />, root);
else mount(root, { model, designs: DESIGNS, prefs, updatePrefs: change => { prefs.value = { ...prefs.value, ...change(prefs.value) }; }, submitToken: async () => true });

function ExampleAdapter({ kind }: { kind: 'parent' | 'model' }) {
  const [open, show] = useState(false);
  const [chosen, choose] = useState<string>();
  const trigger = useRef<HTMLButtonElement>(null);
  const ja = lang === 'ja';
  const title = kind === 'parent' ? (ja ? '親スレッドを設定' : 'Set parent') : (ja ? 'モデルを変更' : 'Change model');
  const choices = kind === 'parent'
    ? [{ id: '', label: ja ? '親なし' : 'No parent', fixed: true }, ...Array.from({ length: 51 }, (_, i) => ({ id: `${i}`, label: i === 50 ? 'Late fixture result' : `Fixture thread ${i + 1}` }))]
    : ['mock-balanced', 'mock-large', 'mock-small'].map(label => ({ id: label, label }));
  return <main class="app" data-theme="console"><div class="view">
    <Button buttonRef={trigger} onClick={() => show(true)}>{title}</Button>
    {chosen !== undefined && <p role="status">{choices.find(item => item.id === chosen)?.label}</p>}
    {open && <ChoiceExample key={kind} kind={kind} choices={choices} title={title} limit={kind === 'parent' ? 50 : undefined}
      initial={chosen} onClose={() => show(false)} onChoose={value => { choose(value); show(false); }} returnFocus={() => trigger.current} />}
  </div></main>;
}

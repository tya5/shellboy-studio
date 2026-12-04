import { signal } from '@preact/signals-core';
import type { Prefs } from '../../ui-core/src';
import { fixtureModel, settle } from '../../ui-core/test/fixture';
import { mount } from '../../designs/console';
import { DESIGNS } from '../../designs/registry';

const params = new URLSearchParams(location.search);
const lang = params.get('lang') === 'ja' ? 'ja' : 'en';
document.documentElement.lang = lang;
const { setArtifactModel } = await import('./Placements');
const guide = params.get('screen') === 'guide';
const { model, t, db } = await fixtureModel({ route: guide ? 'settings' : 'conversation', section: guide ? 'agent' : undefined, threadId: 'lead', lang, desktop: params.get('screen') === 'composer', capabilities: ['history.window', 'thread.settings', 'thread.reparent'], configure(db) {
  db.details.lead = { ...db.details.lead!, cwd: '/home/demo/projects', agents_path: '/home/demo/AGENTS.md' };
  db.threads.lead = { ...db.threads.lead!, cwd: '/home/demo/projects' };
}});
model.guidePreference.value = { enabled: true, busy: false };
setArtifactModel(model);
const send = t.send.bind(t);
t.send = frame => { const ok = send(frame); if (frame.t === 'call') queueMicrotask(() => void settle(t, db)); return ok; };
const fetchOriginal = window.fetch.bind(window);
window.fetch = (input, options) => {
  if (input !== '/artifact-content') return fetchOriginal(input, options);
  const body = JSON.parse(String(options?.body));
  if (body.thread_id !== 'lead' || body.version !== 1 || !['mock-guide', 'mock-instruction'].includes(body.artifact_id)) return Promise.resolve(new Response(null, { status: 404 }));
  const title = body.artifact_id === 'mock-guide' ? (lang === 'ja' ? 'Studio ガイド' : 'Studio guide') : (lang === 'ja' ? '作業手順' : 'Working instructions');
  return Promise.resolve(new Response(`# ${title}\n\n${lang === 'ja' ? 'これは確認用のサンプルです。' : 'This is a synthetic preview.'}\n\n- **${lang === 'ja' ? '作業フォルダーを確認する' : 'Check the working folder'}**`));
};
if (params.get('screen') === 'instruction') model.setPanelTab('settings');
const prefs = signal<Prefs>({ design: 'console', theme: 'console', lang, weights: { cached: 0.1, output: 5 } });
mount(document.getElementById('app')!, { model, designs: DESIGNS, prefs, setPrefs: change => { prefs.value = { ...prefs.value, ...change }; }, submitToken: async () => true, setGuideEnabled: () => {} });

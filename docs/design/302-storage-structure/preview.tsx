import '@preact/signals';
import { render } from 'preact';
import { signal } from '@preact/signals-core';
import { fixtureModel, fixtureStorage } from '../../../web/ui-core/test/fixture';
import { settle } from '../../../web/data/test/harness';
import { App } from '../../../web/designs/console/screens/App';
import { DESIGNS } from '../../../web/designs/registry';
import { loadPrefs } from '../../../web/ui-core/src/prefs';
import { formatBytes, type DesignContext } from '../../../web/ui-core/src';
import '../../../web/designs/console/system/tokens/console.css';
import '../../../web/designs/console/system/tokens/light.css';
import '../../../web/designs/console/system/tokens/terminal.css';
import '../../../web/designs/console/system/components.css';
import '../../../web/designs/console/system/layout.css';
import { storage } from './storage';

const lang = new URLSearchParams(location.search).get('lang') === 'ja' ? 'ja' : 'en';
document.documentElement.lang = lang;
location.hash ||= '#/analytics/storage';
const f = await fixtureModel({ lang, route: 'analytics', section: 'storage', configure(db) {
  const answer = db.answer.bind(db);
  db.answer = call => call.command === 'storage.status' ? { ok: true, result: { ...fixtureStorage, ...storage } } : answer(call);
}});
const prefs = signal(loadPrefs({ read: () => null, write: () => {} }, DESIGNS));
const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false, setPrefs(change) { prefs.value = { ...prefs.peek(), ...change }; } };
render(<App context={context} />, document.getElementById('root')!);
const t = f.model.t.value;
Object.assign(window, { storageCaptureFacts: {
  section: t('res.cat'),
  headings: [
    `${t('res.db')} ${formatBytes(storage.db_bytes)}`,
    t('res.diskHeadroom'),
  ],
  subtotal: `${t('res.logicalSubtotal')} ${formatBytes(storage.logical_live_bytes)}`,
  facts: [
    [t('res.overhead'), formatBytes(storage.db_bytes - storage.logical_live_bytes)],
    [t('res.free'), formatBytes(storage.filesystem_free_bytes)],
    [t('res.minimumFree'), formatBytes(storage.disk_free_min_bytes)],
  ],
} });
// Drive the synthetic owner replies; capture readiness is determined from rendered facts.
await settle(f.t, f.db);

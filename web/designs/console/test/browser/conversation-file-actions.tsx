import '@preact/signals';
import { render } from 'preact';
import { domPublication } from '../../../../test-support/dom-publication';
import { fixtureModel } from '../../../../ui-core/test/fixture';
import { browserScheduler } from '../../../../ui-core/browser-scheduler';
import { FixtureConversation } from '../mounted-conversation-fixture';
import { SchedulerContext } from '../../system/scheduler-context';
import '../../system/tokens/console.css';
import '../../system/components.css';
import '../../system/layout.css';

const path = '/recorded/plan.pdf';
const planUrl = `/message-file/i1/i1.epoch/${encodeURIComponent(path)}?save`;
const mode = new URLSearchParams(location.search).get('mode');
const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };

async function witness() {
  let head: string | undefined;
  let release!: (response: Response) => void;
  let asked!: () => void;
  const request = new Promise<void>(resolve => { asked = resolve; });
  let handOff!: (url: string) => void;
  const handoff = new Promise<string>(resolve => { handOff = resolve; });
  const fetch = window.fetch.bind(window);
  window.fetch = async (url, init) => {
    if (url !== '/file-link') return fetch(url, init);
    const target = JSON.parse(String(init?.body));
    assert(init?.method === 'POST' && target.instance === 'i1' && target.path === path && target.intent === 'reveal', 'Unexpected file-manager request');
    return Response.json({ kind: 'refused', reason: 'reveal_failed' }, { status: 404 });
  };
  const { model, data } = await fixtureModel({ route: 'conversation', threadId: 'lead', scheduler: browserScheduler,
    pathBrowse: 'available', revealPlatform: 'finder', operationEpoch: 'i1.epoch', ownerResponds: () => true,
    capabilities: ['history.window', 'history.window.placement'],
    pageFiles: {
      request: async (url, init) => {
        assert(url === planUrl && init?.method === 'HEAD', `Unexpected page-file request: ${init?.method} ${url}`);
        head = url;
        return new Promise(resolve => { release = resolve; asked(); });
      },
      download: handOff,
    },
    configure(db) {
      const rows = Array.from({ length: 48 }, (_, i) => ({ node_id: `row-${i}`, kind: 'assistant_response' as const,
        items: [{ kind: 'text' as const, item_identity: 'body', text_complete: true, text: `Saved answer ${i}\n\n${'A line of history. '.repeat(35)}` }] }));
      db.history.lead = [...rows, { node_id: 'plan', kind: 'assistant_response',
        items: [{ kind: 'text', item_identity: 'body', text_complete: true, text: `![Plan](${path})` }] }];
      const answer = db.answer.bind(db);
      db.answer = call => {
        const reply = answer(call);
        return call.command === 'history.window' && reply.ok ? { ok: true, result: {
          ...reply.result as object, change_cursor: 'fixture-fence',
          placement: { instance_id: 'i1', read_sequence: call.id, outstanding_inputs: [] },
        } } : reply;
      };
    },
  });
  const when = async (name: string, shown: () => boolean, act?: () => void) => {
    document.body.dataset.witnessStage = name;
    const visible = domPublication(document.body, shown);
    try { act?.(); await visible.promise; } finally { visible.dispose(); }
  };
  const t = model.t.peek();
  const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(el => el.getAttribute('aria-label') === label);
  const history = () => document.querySelector<HTMLElement>('[data-conversation-history]')!;
  const download = () => button(t('artifact.download'));
  const refusal = (words: string) => [...history().querySelectorAll('[role="alert"]')].some(el => el.textContent === words);
  const Mounted = () => <FixtureConversation model={model} />;
  try {
    await when('Plan Download', () => !!download(), () => render(<main style="height:100dvh;display:flex;flex-direction:column"><SchedulerContext.Provider value={browserScheduler}>
      <Mounted />
    </SchedulerContext.Provider></main>, document.body));
    const box = history();
    if (box.scrollTop === 0) {
      await new Promise<void>(resolve => {
        const moved = () => {
          if (box.scrollTop === 0) return;
          box.removeEventListener('scroll', moved);
          resolve();
        };
        box.addEventListener('scroll', moved);
      });
    }
    const first = download()!;
    first.focus();
    first.click();
    await request;
    if (mode === 'file-refusal') {
      await when('Download refusal', () => refusal(t('fileLink.missing_file')), () => release(new Response(null, { status: 404 })));
      await when('Finder refusal', () => refusal(t('fileLink.reveal_failed')), () => button(t('artifact.reveal.finder'))!.click());
    }
    const composer = document.querySelector<HTMLTextAreaElement>('[data-conversation-composer]')!;
    composer.focus();
    assert(document.activeElement === composer, 'Focus left Plan for the Composer');
    await when('Plan leaves History', () => !first.isConnected && !download() && !!button(t('commands.newest')), () => {
      box.dispatchEvent(new WheelEvent('wheel', { deltaY: -box.scrollTop }));
      box.scrollTo({ top: 0, behavior: 'instant' });
    });
    if (mode !== 'file-refusal') {
      document.body.dataset.witnessStage = 'Plan browser handoff';
      release(new Response(null));
      assert(await handoff === planUrl && head === planUrl, 'Plan HEAD and browser handoff must name the same file');
    } else {
      await when('Plan returns to History', () => !!download(), () => button(t('commands.newest'))!.click());
      assert(refusal(t('fileLink.reveal_failed')) && !refusal(t('fileLink.missing_file')), 'Only the newest Finder refusal can return');
    }
  } finally { render(null, document.body); model.dispose(); data.stop(); window.fetch = fetch; }
}

Object.assign(window, { conversationFileActions: witness() });

// @vitest-environment happy-dom
// What a saved row states of its message relation, on the public Conversation page (Studio issue 727).
import '@preact/signals';
import { signal } from '@preact/signals-core';
import { render } from '../../../test/mounted-render';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { fixtureModel } from '../../../ui-core/test/fixture';
import type { Prefs } from '../../../ui-core/src';
import { domPublication } from '../../../test-support/dom-publication';
import type { CallFrame } from '../../../data/test/harness';
import { signalArrival } from '../../../test-support/signal-arrival';
import { DESIGNS } from '../../registry';
import { App } from '../screens/App';

let host: HTMLElement | undefined, cleanup: (() => void) | undefined;
afterEach(() => { if (host) render(null, host); host?.remove(); host = undefined; cleanup?.(); cleanup = undefined; vi.restoreAllMocks(); });

// happy-dom has no layout: every row is 72 px and in view.
function layoutConversation() {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('scroll') ? 900 : 0; });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('scroll') ? 900 : 0; });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, 0, 400, this.matches('[data-viewport-key], .conversation-height-token') ? 72 : 0);
  });
}

const schema = { type: 'object', properties: { food: { type: 'string', title: 'Lunch', oneOf: [{ const: 'pizza', title: 'Pizza' }, { const: 'soba', title: 'Soba' }] } }, required: ['food'] };
const asker = { kind: 'model', thread_id: 'child' };
type Row = { id: string; kind: string; text: string; sender: Record<string, unknown>; message: Record<string, unknown> };
const plainRequest: Row = { id: 'plain', kind: 'user', text: 'Plain request', sender: asker, message: { expect_reply: true } };

async function open(rows: readonly Row[], pending: readonly string[], external?: { id: string; form?: typeof schema }) {
  layoutConversation();
  const question = signal<CallFrame | undefined>(undefined);
  const r = await fixtureModel({ route: 'conversation', threadId: 'lead', ownerResponds(call) {
    const args = call.args as { message_id?: string; source_thread_id?: string };
    if (call.command !== 'message.get' || !external || args.message_id !== external.id || args.source_thread_id !== 'lead') return true;
    question.value = call;
    return false;
  }, configure(db) {
    db.history.lead = rows.map(row => ({ node_id: row.id, kind: row.kind, excerpt: row.text, items: [{ kind: 'text', item_identity: `${row.id}-text`, text: row.text, text_complete: true }], provenance: { sender: row.sender, message: row.message } }));
    for (const id of pending) db.messages[id] = { message_id: id, thread_id: 'lead', delivery_status: 'applied', expect_reply: true, reply: { state: 'pending' } };
  } });
  const page = document.body.appendChild(document.createElement('div'));
  host = page; cleanup = () => { r.model.dispose(); r.data.stop(); };
  const prefs = signal<Prefs>({ design: 'console', theme: 'console', lang: 'en', weights: { cached: .1, output: 5 } });
  await act(async () => { render(<App context={{ model: r.model, prefs, designs: DESIGNS, updatePrefs() {}, submitToken: async () => true }} />, page); });
  const row = (id: string) => page.querySelector(`[data-node="${id}"]`);
  const caption = (id: string) => row(id)?.querySelector('[data-message-relation]')?.textContent;
  const t = r.model.t.value;
  return { row, caption, model: r.model,
    questionRequest: (after?: CallFrame) => signalArrival(() => question.value !== after ? question.value : undefined),
    latestQuestion: () => question.peek(),
    settleSchema(call: CallFrame, form = external?.form) {
      if (form) r.t.ok(call.id, { message_id: external?.id, thread_id: 'lead', delivery_status: 'applied', answer_schema: form });
      else r.t.ownerError(call.id, 'not_found', 'Saved question unavailable');
    }, async refreshAnswer(message: Row['message']) {
      await act(async () => {
        const answer = r.db.history.lead?.[0];
        if (!answer) throw new Error("Expected a saved answer to refresh");
        r.db.history.lead = [{ ...answer, provenance: { ...answer.provenance as object, message } }, {
          node_id: 'refresh-marker', kind: 'user',
          items: [{ kind: 'text', item_identity: 'marker-text', text: 'New saved message', text_complete: true }],
        }];
        r.db.historyRevisions.lead = 2;
        r.t.push({ t: 'changed', config_changed: false, thread_ids: ['lead'], list: false });
      });
    }, awaiting: `${t('convo.relationRequest')}: ${t('convo.relation.pending')}`,
    stateReads: () => r.t.calls('message.get').map(call => (call.args as { message_id: string }).message_id),
    async shows(published: () => boolean) {
      const publication = domPublication(page, published);
      try { await publication.promise; } finally { publication.dispose(); }
    } };
}

it('states a received question with an answer form as the same question without one', async () => {
  const typed: Row = { id: 'typed', kind: 'user', text: 'Typed request', sender: asker, message: { expect_reply: true, answer_schema: schema } };
  const page = await open([typed, plainRequest], ['typed', 'plain']);
  await page.shows(() => page.caption('typed') === page.awaiting && page.caption('plain') === page.awaiting);
});

it('states no relation for a question to a person or its answer, and reads no state for them', async () => {
  // The relations Core returns from tya5/shellboy#813 on; the received request below them is the witness that the state reads ran.
  const page = await open([
    { id: 'typed-question', kind: 'assistant', text: 'Which lunch?', sender: asker, message: { expect_reply: true, answer_schema: schema } },
    { id: 'typed-answer', kind: 'user', text: '{"food":"pizza"}', sender: { kind: 'human' }, message: { expect_reply: false, reply_to: 'typed-question', reply_action: 'accept' } },
    { id: 'plain-question', kind: 'assistant', text: 'Which room?', sender: asker, message: { expect_reply: true } },
    { id: 'plain-answer', kind: 'user', text: 'The hall', sender: { kind: 'human' }, message: { expect_reply: false, reply_to: 'plain-question' } },
    plainRequest,
  ], ['typed-question', 'plain-question', 'plain']);
  await page.shows(() => page.caption('plain') === page.awaiting && page.row('typed-answer')?.textContent?.includes('LunchPizza') === true);
  for (const [id, text] of [['typed-question', 'Which lunch?'], ['typed-answer', 'LunchPizza'], ['plain-question', 'Which room?'], ['plain-answer', 'The hall']] as const) {
    expect(page.row(id)?.textContent).toContain(text);
    expect(page.caption(id)).toBeUndefined();
    expect(page.stateReads()).not.toContain(id);
  }
});

it('keeps the reply caption of a Thread that answered a request', async () => {
  const page = await open([
    { id: 'request', kind: 'user', text: 'Please check', sender: { kind: 'external_cli' }, message: { expect_reply: true, reply_state: 'replied', reply_node_id: 'reply' } },
    { id: 'reply', kind: 'user', text: 'Checked', sender: { kind: 'model', thread_id: 'lead' }, message: { expect_reply: false, reply_to: 'request' } },
  ], []);
  await page.shows(() => !!page.caption('reply')?.includes('request'));
});

const typedReply: Row = { id: 'given', kind: 'user', text: '{"food":"pizza"}', sender: { kind: 'human' }, message: { expect_reply: false, reply_to: 'older-question', reply_action: 'accept' } };

it.each([true, false])('admits the answer only after the off-page question read settles (available=%s)', async available => {
  const page = await open([typedReply], [], { id: 'older-question', ...(available ? { form: schema } : {}) });
  const request = await page.questionRequest().promise;
  expect(page.row('given')).toBeNull();
  await act(async () => { page.settleSchema(request); });
  await page.shows(() => page.row('given')?.textContent?.includes(available ? 'LunchPizza' : typedReply.text) === true);
  expect(page.caption('given')).toBeUndefined();
});

it('shows the decline button word without a lookup and preserves an untyped JSON-looking answer', async () => {
  const page = await open([
    { ...typedReply, id: 'declined', text: 'Typed request declined.', message: { ...typedReply.message, reply_action: 'decline' } },
    { ...typedReply, id: 'plain-json', message: { expect_reply: false, reply_to: 'old' } },
  ], [], { id: 'older-question' });
  await page.shows(() => page.row('declined')?.textContent?.includes('Decline') === true);
  expect(page.row('declined')?.textContent).not.toContain('Typed request declined.');
  expect(page.row('plain-json')?.textContent).toContain(typedReply.text);
  expect(page.latestQuestion()).toBeUndefined();
});


it('keeps a saved body first published without a typed relation when the relation arrives', async () => {
  const page = await open([{ ...typedReply, message: { expect_reply: false } }], [], { id: 'older-question' });
  await page.shows(() => !!page.row('given')?.textContent?.includes(typedReply.text));
  await page.refreshAnswer(typedReply.message);
  await page.shows(() => !!page.row('refresh-marker')?.textContent?.includes('New saved message'));
  expect(page.row('given')?.textContent).toContain(typedReply.text);
  expect(page.latestQuestion()).toBeUndefined();
});

it.each([true, false])('returns to a warm answer after a refresh omitted its relation (already composed=%s)', async composed => {
  const page = await open([typedReply], [], { id: 'older-question' });
  const first = await page.questionRequest().promise;
  await act(async () => { page.settleSchema(first, composed ? schema : undefined); });
  const shown = composed ? 'LunchPizza' : typedReply.text;
  await page.shows(() => !!page.row('given')?.textContent?.includes(shown));
  await page.refreshAnswer({ expect_reply: false });
  await page.shows(() => !!page.row('refresh-marker')?.textContent?.includes('New saved message'));
  expect(page.row('given')?.textContent).toContain(shown);
  expect(page.latestQuestion()).toBe(first);
  await act(async () => { page.model.applyRoute({ view: 'inbox' }); });
  await page.shows(() => !page.row('given'));
  await act(async () => { page.model.applyRoute({ view: 'conversation', threadId: 'lead' }); });
  if (!composed) {
    const retried = await page.questionRequest(first).promise;
    expect(page.row('given')).toBeNull();
    await act(async () => { page.settleSchema(retried, schema); });
  }
  await page.shows(() => !!page.row('given')?.textContent?.includes('LunchPizza'));
  if (composed) expect(page.latestQuestion()).toBe(first);
});

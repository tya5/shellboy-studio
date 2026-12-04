// @vitest-environment happy-dom
import '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it } from 'vitest';
import { fixtureModel } from '../../../ui-core/test/fixture';
import { flush, pendingReply, settle } from '../../../data/test/harness';
import { Inbox } from '../screens/Inbox';

it('submits native typed fields to the fixture owner and locates the returned field error', async () => {
  const question = pendingReply('form', 'lead', { kind: 'name', name: 'human' }, 'Choose');
  question.answer_schema = { type: 'object', required: ['count'], properties: {
    'a/b': { type: 'string', title: 'Name', default: 'draft' },
    count: { type: 'integer', title: 'Count', minimum: 1, default: 2 },
    notify: { type: 'boolean', title: 'Notify', default: false },
    pick: { type: 'string', oneOf: [{ const: 'keep', title: 'Keep' }], default: 'keep' },
    options: { type: 'array', items: { anyOf: [{ const: 'one', title: 'One' }] }, default: ['one'] },
  } };
  const { model, t, db, data } = await fixtureModel({ route: 'inbox', realPending: true, configure: db => { db.replies = [question]; } });
  const host = document.createElement('div'); document.body.append(host);
  try {
    await act(async () => { render(<Inbox model={model} />, host); await settle(t, db); });
    expect(host.querySelector('textarea')).toBeNull();
    const form = host.querySelector('form')!;
    expect(form.querySelector('input[type=number]')?.getAttribute('min')).toBe('1');
    expect(form.querySelector<HTMLInputElement>('input[type=radio]')?.checked).toBe(true);
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    const submitted = t.calls('message.reply').at(-1)!;
    expect(submitted.args).toEqual({ message_id: 'form', action: 'accept', answer: { 'a/b': 'draft', count: 2, notify: false, pick: 'keep', options: ['one'] } });
    await act(async () => { t.ownerError(submitted.id, 'invalid_argument', 'Owner rejected this name', { field: '/a~1b', keyword: 'minLength' }); await flush(); });
    const input = form.querySelector<HTMLInputElement>('input[aria-invalid=true]')!;
    expect(input.value).toBe('draft');
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toContain('Owner rejected this name');
    const decline = [...form.querySelectorAll('button')].find(button => button.textContent === model.t.value('inbox.decline'))!;
    await act(async () => { decline.click(); });
    const declined = t.calls('message.reply').at(-1)!;
    expect(declined.args).toEqual({ message_id: 'form', action: 'decline' });
    expect(t.calls('message.cancel')).toHaveLength(0);
    await act(async () => { t.ok(declined.id, { message_id: 'declined', reply_to: 'form' }); await flush(); });
    expect(host.querySelector('form')).not.toBeNull();
    db.answered.add(submitted.id); db.answered.add(declined.id); db.replies = [];
    await act(async () => { t.push({ t: 'changed', thread_ids: ['lead'], list: true, config_changed: false }); await settle(t, db); });
    expect(host.querySelector('form')).toBeNull();
  } finally { render(null, host); host.remove(); model.dispose(); data.stop(); }
});

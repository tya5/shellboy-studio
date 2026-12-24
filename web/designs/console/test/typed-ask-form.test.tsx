// @vitest-environment happy-dom
import '@preact/signals';
import { render } from '../../../test/mounted-render';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { fixtureModel } from '../../../ui-core/test/fixture';
import { flush, pendingReply, respondAsOwner, settle } from '../../../data/test/harness';
import { Inbox } from '../screens/Inbox';

it('submits native typed fields to the fixture owner and locates the returned field error', async () => {
  const question = pendingReply('form', 'lead', { kind: 'name', name: 'human' }, 'Choose');
  question.answer_schema = { type: 'object', required: ['count', 'options'], properties: {
    'a/b': { type: 'string', title: 'Name', default: 'draft' },
    count: { type: 'integer', title: 'Count', minimum: 1, default: 2 },
    amount: { type: 'number', title: 'Amount' },
    day: { type: 'string', format: 'date' },
    email: { type: 'string', format: 'email' },
    notify: { type: 'boolean', title: 'Notify', default: false },
    pick: { type: 'string', oneOf: [{ const: 'keep', title: 'Keep' }], default: 'keep' },
    options: { type: 'array', items: { anyOf: [{ const: 'one', title: 'One' }, { const: 'two', title: 'Two' }] }, default: ['one'], minItems: 2, maxItems: 2 },
  } };
  const { model, t, db, data } = await fixtureModel({ route: 'inbox', realPending: true, configure: db => { db.replies = [question]; } });
  const host = document.createElement('div'); document.body.append(host);
  try {
    await act(async () => { render(<Inbox model={model} owners={undefined} />, host); await settle(t, db); });
    expect(host.querySelector('textarea')).toBeNull();
    const form = host.querySelector('form')!;
    expect(form.querySelector('input[type=number]')?.getAttribute('min')).toBe('1');
    expect(form.querySelector<HTMLInputElement>('input[type=radio]')?.checked).toBe(true);
    const edit = (input: HTMLInputElement, value: string) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };
    const [count, amount] = form.querySelectorAll<HTMLInputElement>('input[type=number]');
    const group = [...form.querySelectorAll('fieldset')].find(field => field.querySelector('legend')?.textContent === 'options')!;
    const guidance = document.getElementById(group.getAttribute('aria-describedby')!)!;
    expect(guidance.textContent).toContain(model.t.value('inbox.minChoices', { count: 2 }));
    expect(guidance.textContent).toContain(model.t.value('inbox.maxChoices', { count: 2 }));
    expect(guidance.textContent).toContain(model.t.value('inbox.requiredField'));
    await act(async () => {
      edit(form.querySelector<HTMLInputElement>('input[type=text]')!, 'edited');
      edit(count!, '1.00000000000000001');
      edit(amount!, '1e20');
      edit(form.querySelector<HTMLInputElement>('input[type=date]')!, '2026-12-04');
      edit(form.querySelector<HTMLInputElement>('input[type=email]')!, 'person@example');
      group.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[1]!.click();
    });
    await act(async () => { form.querySelector<HTMLButtonElement>('button[type=submit]')!.click(); });
    const submitted = t.calls('message.reply').at(-1)!;
    expect(submitted.args).toMatchObject({ message_id: question.message_id, action: 'accept', answer: { 'a/b': 'edited', count: 1, amount: 1e20, day: '2026-12-04', email: 'person@example', options: ['one', 'two'] } });
    // The refused question waits for the read its reply starts; the page that lists it frees it again (Studio issue 602).
    await act(async () => { t.ownerError(submitted.id, 'invalid_argument', 'Owner rejected this name', { field: '/a~1b', keyword: 'minLength' }); await settle(t, db); });
    const input = form.querySelector<HTMLInputElement>('input[aria-invalid=true]')!;
    expect(input.value).toBe('edited');
    expect(count?.value).toBe('1.00000000000000001');
    expect(group.querySelectorAll('input:checked')).toHaveLength(2);
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toContain('Owner rejected this name');
    const decline = [...form.querySelectorAll('button')].find(button => button.textContent === model.t.value('inbox.decline'))!;
    await act(async () => { decline.click(); });
    const declined = t.calls('message.reply').at(-1)!;
    expect(declined.args).toMatchObject({ message_id: 'form', action: 'decline' });
    expect(declined.args).not.toHaveProperty('answer');
    expect(t.calls('message.cancel').some(call => (call.args as { message_ids?: string[] }).message_ids?.includes(question.message_id))).toBe(false);
    await act(async () => { t.ok(declined.id, { message_id: 'declined', reply_to: 'form' }); await flush(); });
    expect(host.querySelector('form')).not.toBeNull();
    db.answered.add(submitted.id); db.answered.add(declined.id); db.replies = [];
    await act(async () => { t.push({ t: 'changed', thread_ids: ['lead'], list: true, config_changed: false }); await settle(t, db); });
    expect(host.querySelector('form')).toBeNull();
  } finally { render(null, host); host.remove(); model.dispose(); data.stop(); }
});


it('blocks native bad input without treating it as an omitted optional number', async () => {
  const question = pendingReply('optional-number', 'lead', { kind: 'name', name: 'human' }, 'Optional amount');
  question.answer_schema = { type: 'object', properties: { amount: { type: 'number', title: 'Amount' } } };
  const { model, t, db, data } = await fixtureModel({ route: 'inbox', realPending: true, configure: db => { db.replies = [question]; } });
  const host = document.createElement('div'); document.body.append(host);
  try {
    await act(async () => { render(<Inbox model={model} owners={undefined} />, host); await settle(t, db); });
    const number = host.querySelector<HTMLInputElement>('input[type=number]')!;
    const submit = host.querySelector<HTMLButtonElement>('button[type=submit]')!;
    const replies = () => t.calls('message.reply').filter(call => (call.args as { message_id?: string }).message_id === question.message_id);
    // happy-dom does not model the editing buffer for an unfinished exponent.
    let badInput = true;
    Object.defineProperty(number.validity, 'badInput', { get: () => badInput });
    await act(async () => { number.dispatchEvent(new Event('input', { bubbles: true })); submit.click(); });
    expect(number.value).toBe('');
    expect(replies()).toHaveLength(0);
    expect(number.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(number.getAttribute('aria-describedby')!)?.textContent).toBe(model.t.value('inbox.numberRepresentation'));
    await act(async () => { badInput = false; number.dispatchEvent(new Event('input', { bubbles: true })); submit.click(); });
    expect(number.hasAttribute('aria-invalid')).toBe(false);
    expect(replies()).toHaveLength(1);
    const result = replies()[0]!.args as { action: string; answer: unknown };
    expect(result.action).toBe('accept');
    expect(result.answer).not.toHaveProperty('amount');
  } finally { render(null, host); host.remove(); model.dispose(); data.stop(); }
});


it('reports a malformed owner form without falling back to a text reply', async () => {
  const question = Object.assign(pendingReply('bad', 'lead', { kind: 'name', name: 'human' }, 'Bad'), {
    answer_schema: { type: 'object', properties: { choice: { type: 'array', items: null } } },
  });
  const { model, t, db, data } = await fixtureModel({ route: 'inbox', realPending: true, configure: db => { db.replies = [question as unknown as ReturnType<typeof pendingReply>]; } });
  const host = document.createElement('div'); document.body.append(host);
  try {
    await act(async () => { render(<Inbox model={model} owners={undefined} />, host); await settle(t, db); });
    expect(host.querySelector('[role=alert]')?.textContent).toContain(model.t.value('inbox.questionsFailed'));
    expect(host.querySelector('form, textarea')).toBeNull();
    expect(t.calls('message.reply').find(call => (call.args as { message_id?: string }).message_id === question.message_id)).toBeUndefined();
  } finally { render(null, host); host.remove(); model.dispose(); data.stop(); }
});

it.each([['UTC-04:00', '2026-11-01T05:30:00.000Z'], ['UTC-05:00', '2026-11-01T06:30:00.000Z']])('requires a DST overlap choice and sends the instant for %s', async (offset, instant) => {
  vi.stubEnv('TZ', 'America/New_York');
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-01-15T17:00:00Z'));
  const host = document.createElement('div'); document.body.append(host);
  const question = pendingReply('dates', 'lead', { kind: 'name', name: 'human' }, 'Set times');
  question.answer_schema = { type: 'object', properties: {
    untouched: { type: 'string', format: 'date-time', default: '2026-11-01T01:30:00-05:00' },
    edited: { type: 'string', format: 'date-time' },
    repeated: { type: 'string', format: 'date-time' },
  } };
  const { model, t, db, data } = await fixtureModel({ route: 'inbox', realPending: true, configure: db => { db.replies = [question]; } });
  try {
    expect(new Date().getTimezoneOffset()).toBe(300);
    expect(new Date('2026-07-15T12:00').getTimezoneOffset()).toBe(240);
    await act(async () => { render(<Inbox model={model} owners={undefined} />, host); await settle(t, db); });
    const [untouched, edited, repeated] = [...host.querySelectorAll<HTMLInputElement>('input[type=datetime-local]')];
    expect(untouched!.value).toMatch(/^2026-11-01T01:30/);
    const submit = host.querySelector<HTMLButtonElement>('button[type=submit]')!;
    const edit = (input: HTMLInputElement, value: string) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };
    await act(async () => { edit(edited!, '2026-03-08T02:30'); edit(repeated!, '2026-11-01T01:30'); });
    await act(async () => submit.click());
    expect(t.calls('message.reply').find(call => (call.args as { message_id?: string }).message_id === question.message_id)).toBeUndefined();
    expect(edited!.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(edited!.getAttribute('aria-describedby')!)?.textContent).toBe(model.t.value('inbox.dateTimeGap'));
    await act(async () => edit(edited!, '2026-07-15T12:00'));
    await act(async () => submit.click());
    expect(t.calls('message.reply').find(call => (call.args as { message_id?: string }).message_id === question.message_id)).toBeUndefined();
    const group = host.querySelector('[role=radiogroup]')!;
    expect(group.getAttribute('aria-label')).toBe(model.t.value('inbox.dateTimeOverlap'));
    const radios = [...group.querySelectorAll<HTMLInputElement>('input[type=radio]')];
    expect(radios).toHaveLength(2);
    expect(radios.every(radio => radio.required && !radio.checked)).toBe(true);
    expect(group.textContent).toContain('UTC-04:00');
    expect(group.textContent).toContain('UTC-05:00');
    await act(async () => radios.find(radio => radio.closest('label')?.textContent?.includes(offset))!.click());
    await act(async () => submit.click());
    expect(t.calls('message.reply').at(-1)?.args).toMatchObject({ message_id: question.message_id, action: 'accept', answer: {
      untouched: '2026-11-01T01:30:00-05:00', edited: '2026-07-15T16:00:00.000Z', repeated: instant,
    } });
  } finally { render(null, host); host.remove(); model.dispose(); data.stop(); now.mockRestore(); vi.unstubAllEnvs(); }
});

it('reads live date-time bad input at Submit without replacing a default or an intentional clear', async () => {
  const question = pendingReply('date-input', 'lead', { kind: 'name', name: 'human' }, 'Set times');
  const original = '2026-07-15T12:20:30+05:30';
  question.answer_schema = { type: 'object', properties: {
    untouched: { type: 'string', format: 'date-time', default: original },
    cleared: { type: 'string', format: 'date-time', default: original },
  } };
  const { model, t, db, data } = await fixtureModel({ route: 'inbox', realPending: true, configure: db => { db.replies = [question]; } });
  const host = document.createElement('div'); document.body.append(host);
  try {
    await act(async () => { render(<Inbox model={model} owners={undefined} />, host); await settle(t, db); });
    const [, cleared] = host.querySelectorAll<HTMLInputElement>('input[type=datetime-local]');
    const submit = host.querySelector<HTMLButtonElement>('button[type=submit]')!;
    expect(cleared!.value).not.toBe('');
    // happy-dom has no partial segment editing buffer; drive the control's native submit facts.
    let badInput = true;
    Object.defineProperty(cleared!.validity, 'badInput', { get: () => badInput });
    cleared!.value = '';
    await act(async () => submit.click());
    expect(t.calls('message.reply').find(call => (call.args as { message_id?: string }).message_id === question.message_id)).toBeUndefined();
    expect(cleared!.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(cleared!.getAttribute('aria-describedby')!)?.textContent).toBe(model.t.value('inbox.dateTimeRepresentation'));
    badInput = false;
    await act(async () => submit.click());
    expect(cleared!.hasAttribute('aria-invalid')).toBe(false);
    const call = t.calls('message.reply').at(-1)!;
    expect(call.args).toMatchObject({ message_id: question.message_id, action: 'accept', answer: { untouched: original } });
    expect(call.args).not.toHaveProperty('answer.cleared');
  } finally { render(null, host); host.remove(); model.dispose(); data.stop(); }
});

// Studio issue 590 (review of 830cb84): the typed question blocked by a lost connection or by the new owner's
// outstanding first page keeps the focus, and neither Submit, Decline nor a form submit sends anything.
it('keeps the focus and sends nothing from a blocked typed question over a Core restart', async () => {
  const question = pendingReply('typed', 'lead', { kind: 'name', name: 'human' }, 'Pick a size');
  question.answer_schema = { type: 'object', properties: { size: { type: 'string', title: 'Size', default: 'small' } } };
  const { model, t, db, data } = await fixtureModel({ route: 'inbox', realPending: true, configure: db => { db.replies = [question]; } });
  const host = document.createElement('div'); document.body.append(host);
  const human = (call: { args?: unknown }) => (call.args as { to?: string } | undefined)?.to === 'human';
  const replies = () => t.calls('message.reply').filter(call => (call.args as { message_id?: string }).message_id === question.message_id);
  try {
    await act(async () => { render(<Inbox model={model} owners={undefined} />, host); await settle(t, db); });
    const form = host.querySelector('form')!;
    const submit = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
    const decline = [...form.querySelectorAll('button')].find(button => button.textContent === model.t.value('inbox.decline'))!;
    const blocked = () => [submit, decline].every(button => !button.disabled && button.getAttribute('aria-disabled') === 'true');
    const tryAll = async () => {
      await act(async () => {
        submit.click();
        decline.click();
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await flush();
      });
    };
    // Blocked actions are declined where they are pressed: the Inbox never asks the pager to answer.
    const asked = vi.spyOn(model.pending, 'answer');
    submit.focus();
    act(() => { t.drop(); });
    expect(host.querySelector('form')).toBe(form);
    expect(blocked()).toBe(true);
    await tryAll();
    expect(asked).not.toHaveBeenCalled();
    expect(replies()).toHaveLength(0);
    expect(document.activeElement).toBe(submit);
    // The restarted Core's first page is outstanding: still blocked the same way.
    respondAsOwner(t, db, call => !human(call));
    const firstPage = t.request('message.list', human);
    act(() => { t.open(); t.push({ t: 'hello', enrolled_owner: null, bridge_version: '0.0.1', data_dir: '/temp/owner-a', owner: { state: 'connected', info: { protocol_version: 5, instance_id: 'i2', capabilities: ['history.window'] } } }); });
    const page = await firstPage;
    await act(async () => {});
    expect(blocked()).toBe(true);
    await tryAll();
    expect(asked).not.toHaveBeenCalled();
    expect(replies()).toHaveLength(0);
    expect(document.activeElement).toBe(submit);
    db.answered.add(page.id);
    await act(async () => { const out = db.answer(page); if (out.ok) t.ok(page.id, out.result); await settle(t, db); });
    expect([submit, decline].every(button => !button.disabled && !button.hasAttribute('aria-disabled'))).toBe(true);
    expect(document.activeElement).toBe(submit);
    await act(async () => { submit.click(); await flush(); });
    expect(asked).toHaveBeenCalledTimes(1);
    expect(replies()).toHaveLength(1);
  } finally { render(null, host); host.remove(); model.dispose(); data.stop(); }
});

it('keeps typed fields editable and focused over a disconnect, blocking only its actions (Studio issue 602)', async () => {
  const question = pendingReply('form', 'lead', { kind: 'name', name: 'human' }, 'Choose');
  question.answer_schema = { type: 'object', properties: {
    name: { type: 'string', title: 'Name' },
    notify: { type: 'boolean', title: 'Notify' },
    pick: { type: 'string', oneOf: [{ const: 'keep', title: 'Keep' }, { const: 'drop', title: 'Drop' }] },
  } };
  const { model, t, db } = await fixtureModel({ route: 'inbox', realPending: true, configure: db => { db.replies = [question]; } });
  const host = document.createElement('div'); document.body.append(host);
  try {
    await act(async () => { render(<Inbox model={model} owners={undefined} />, host); await settle(t, db); });
    const form = host.querySelector('form')!;
    const name = form.querySelector<HTMLInputElement>('input[type=text]')!;
    name.focus();
    name.value = 'half'; name.dispatchEvent(new Event('input', { bubbles: true }));
    const blocked = (label: string) => [...form.querySelectorAll('button')].find(b => b.textContent?.trim() === label)?.getAttribute('aria-disabled') === 'true';
    expect(blocked(model.t.value('inbox.answerResume'))).toBe(false);
    act(() => { t.drop(); });
    expect(host.querySelector('form')).toBe(form);
    expect(document.activeElement).toBe(name);
    expect(name.value).toBe('half');
    for (const field of form.querySelectorAll<HTMLInputElement>('input')) expect(field.disabled).toBe(false);
    expect(blocked(model.t.value('inbox.answerResume'))).toBe(true);
    expect(blocked(model.t.value('inbox.decline'))).toBe(true);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); }
});

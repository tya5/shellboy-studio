// @vitest-environment happy-dom
import '@preact/signals';
import { render } from '../../../test/mounted-render';
import { act } from 'preact/test-utils';
import { expect, it } from 'vitest';
import { fixtureModel } from '../../../ui-core/test/fixture';
import { pendingReply, settle } from '../../../data/test/harness';
import { domPublication } from '../../../test-support/dom-publication';
import { markdownImages } from '../system/components/Message/markdown';
import { picturePlan, tieChoicePictures } from '../screens/question-body';
import { HeldInbox } from './held-inbox';
import { OverlayHost } from '../system/components/OverlayHost';

const choices = [{ const: 'a', title: 'A list' }, { const: 'b', title: 'B large date' }];
const tie = (text: string, of = choices) => tieChoicePictures(markdownImages(text), of);

it('ties pictures only when every choice has exactly one image with its exact title', () => {
  const both = tie('![A list](https://example.test/a.png) and ![B large date](b.png)\n\n![Other](https://example.test/o.png)');
  expect([...both!].map(([value, image]) => [value, image.src])).toEqual([['a', 'https://example.test/a.png'], ['b', 'b.png']]);
  expect(tie('![A list](https://example.test/a.png)')).toBeUndefined();
  expect(tie('![A list](https://example.test/a.png) ![b large date](https://example.test/b.png)')).toBeUndefined();
  expect(tie('![A list](https://example.test/a.png) ![A list](https://example.test/c.png) ![B large date](https://example.test/b.png)')).toBeUndefined();
  expect(tie('![A list](https://example.test/a.png)', [choices[0]!])).toBeUndefined();
  expect(tie('![A list](https://example.test/a.png)', [choices[0]!, { const: 'b', title: 'A list' }])).toBeUndefined();
});

it('leaves pictures that two fields would share in the body', () => {
  const field = { type: 'string' as const, oneOf: choices };
  const text = '![A list](a.png) ![B large date](b.png)';
  expect(picturePlan(text, { type: 'object', properties: { look: field } })?.relative).toBe(true);
  expect(picturePlan(text, { type: 'object', properties: { look: field, again: field } })).toBeUndefined();
});

it('shows each picture above its choice; the picture opens the viewer and the row chooses', async () => {
  const question = pendingReply('look', 'lead', { kind: 'name', name: 'human' }, 'Which look?');
  question.answer_schema = { type: 'object', required: ['look'], properties: { look: { type: 'string', title: 'Look', oneOf: choices } } };
  const { model, t, db, data } = await fixtureModel({ route: 'inbox', realPending: true, ownerResponds: call => call.command !== 'history.read', configure: db => { db.replies = [question]; } });
  const host = document.createElement('div'); document.body.append(host);
  try {
    const read = t.request('history.read', call => (call.args as { node_id?: string }).node_id === 'look');
    await act(async () => { render(<OverlayHost><HeldInbox model={model} /></OverlayHost>, host); await settle(t, db); });
    const pictures = () => [...host.querySelectorAll<HTMLImageElement>('.choice-list-picture img')];
    const shown = domPublication(host, () => pictures().length === 2);
    try {
      await act(async () => { t.okRaw((await read).id, { node_id: 'look', kind: 'user', text: 'Which look?\n\n![Today](https://example.test/today.png)\n\n![A list](https://example.test/a.png)\n\n![B large date](https://example.test/b.png)' }); });
      await shown.promise;
    } finally { shown.dispose(); }
    expect(pictures().map(image => image.getAttribute('src'))).toEqual(['https://example.test/a.png', 'https://example.test/b.png']);
    expect([...host.querySelectorAll('.question-card-text img')].map(image => image.getAttribute('src'))).toEqual(['https://example.test/today.png']);
    const radio = (value: number) => host.querySelectorAll<HTMLInputElement>('.choice-list-option input')[value]!;
    const press = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    await act(async () => { pictures()[1]!.closest('a')!.dispatchEvent(press); });
    expect(press.defaultPrevented).toBe(true);
    const viewer = document.querySelector<HTMLDialogElement>('dialog.work-sheet')!;
    expect(viewer.open).toBe(true);
    expect(radio(1).checked).toBe(false);
    await act(async () => { viewer.dispatchEvent(new Event('cancel', { cancelable: true })); });
    await act(async () => { host.querySelectorAll<HTMLElement>('.choice-list-option')[1]!.click(); });
    expect(radio(1).checked).toBe(true);
    await act(async () => { host.querySelector<HTMLButtonElement>('button[type=submit]')!.click(); });
    expect(t.calls('thread.get').filter(call => (call.args as { thread_id?: string }).thread_id === 'lead')).toEqual([]);
    expect(t.calls('message.reply').at(-1)!.args).toMatchObject({ message_id: 'look', action: 'accept', answer: { look: 'b' } });
    // A picture that fails starts with the reason and shows its address, never the name its choice already shows.
    await act(async () => { pictures()[0]!.dispatchEvent(new Event('error')); });
    expect(failureOrder(host.querySelector('.choice-list-picture')!.textContent!, model.t.value('convo.imageUnavailable'), 'https://example.test/a.png', 'A list')).toBe(true);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

const ask = (id: string, thread: string) => {
  const question = pendingReply(id, thread, { kind: 'name', name: 'human' }, `Which ${id}?`);
  question.answer_schema = { type: 'object', required: ['look'], properties: { look: { type: 'string', title: 'Look', oneOf: choices } } };
  return question;
};
const relativeBody = (id: string) => ({ node_id: id, kind: 'user', text: `Which ${id}?\n\n![A list](design/a.png)\n\n![B large date](design/b.png)` });
const picturePaths = (host: HTMLElement) => [...host.querySelectorAll<HTMLImageElement>('.choice-list-picture img')].map(image => decodeURIComponent(image.getAttribute('src')!));
const resolved = (...paths: string[]) => paths.map(path => expect.stringMatching(new RegExp(`${path.replace(/[.]/g, '\\.')}$`)));
const asked = (t: Awaited<ReturnType<typeof fixtureModel>>['t'], command: string, key: string, value: string) =>
  t.request(command, call => (call.args as Record<string, unknown>)[key] === value);
/** The reason comes before the address, and the choice's name is not repeated. */
const failureOrder = (text: string, reason: string, address: string, name: string) => text.includes(reason) && text.indexOf(reason) < text.indexOf(address) && !text.includes(name);
async function until(host: HTMLElement, ready: () => boolean, step: () => Promise<void>) {
  const seen = domPublication(host, ready);
  try { await act(step); await seen.promise; } finally { seen.dispose(); }
}

it('keeps the shown question with its own folder until the next one has its body and folder', async () => {
  const { model, t, db, data } = await fixtureModel({ route: 'inbox', realPending: true, pathBrowse: 'available', operationEpoch: 'e1',
    ownerResponds: call => call.command !== 'history.read' && call.command !== 'thread.get', configure: db => { db.replies = [ask('one', 'north'), ask('two', 'south')]; } });
  const host = document.createElement('div'); document.body.append(host);
  const card = () => host.querySelector('.question-card-text')!.textContent;
  try {
    const first = asked(t, 'history.read', 'node_id', 'one');
    await act(async () => { render(<OverlayHost><HeldInbox model={model} /></OverlayHost>, host); await settle(t, db); });
    const north = asked(t, 'thread.get', 'thread_id', 'north');
    await act(async () => { t.okRaw((await first).id, relativeBody('one')); });
    expect(picturePaths(host)).toEqual([]);
    await until(host, () => picturePaths(host).length === 2, async () => { t.okRaw((await north).id, { thread_id: 'north', title: 'North', cwd: '/one' }); });
    expect(picturePaths(host)).toEqual(resolved('/one/design/a.png', '/one/design/b.png'));
    const second = asked(t, 'history.read', 'node_id', 'two');
    const south = asked(t, 'thread.get', 'thread_id', 'south');
    await act(async () => { [...host.querySelectorAll<HTMLElement>('.qitem')].find(row => row.textContent?.includes('Which two?'))!.click(); });
    // B's folder is asked only once its body has shown it needs one.
    await act(async () => { t.okRaw((await second).id, relativeBody('two')); });
    const southRead = await south;
    expect(card()).toContain('Which one?');
    expect(picturePaths(host)).toEqual(resolved('/one/design/a.png', '/one/design/b.png'));
    await until(host, () => card()!.includes('Which two?'), async () => { t.okRaw(southRead.id, { thread_id: 'south', title: 'South', cwd: '/two' }); });
    expect(picturePaths(host)).toEqual(resolved('/two/design/a.png', '/two/design/b.png'));
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

it('shows a question whose folder read is refused without its folder, answerable, and does not ask again', async () => {
  const { model, t, db, data } = await fixtureModel({ route: 'inbox', realPending: true, pathBrowse: 'available', operationEpoch: 'e1',
    ownerResponds: call => call.command !== 'history.read' && call.command !== 'thread.get', configure: db => { db.replies = [ask('one', 'north')]; } });
  const host = document.createElement('div'); document.body.append(host);
  const reads = () => t.calls('thread.get').filter(call => (call.args as { thread_id?: string }).thread_id === 'north');
  try {
    const first = asked(t, 'history.read', 'node_id', 'one');
    await act(async () => { render(<OverlayHost><HeldInbox model={model} /></OverlayHost>, host); await settle(t, db); });
    const north = asked(t, 'thread.get', 'thread_id', 'north');
    await act(async () => { t.okRaw((await first).id, relativeBody('one')); });
    const boxes = () => [...host.querySelectorAll('.choice-list-picture')].map(box => box.textContent!);
    await until(host, () => boxes().length === 2, async () => { t.ownerError((await north).id, 'busy'); });
    expect(picturePaths(host)).toEqual([]);
    expect(boxes().every(text => failureOrder(text, model.t.value('convo.imageUnavailable'), 'design/', 'A list'))).toBe(true);
    await act(async () => { host.querySelectorAll<HTMLElement>('.choice-list-option')[0]!.click(); });
    await act(async () => { host.querySelector<HTMLButtonElement>('button[type=submit]')!.click(); await settle(t, db); });
    expect(t.calls('message.reply').at(-1)!.args).toMatchObject({ message_id: 'one', answer: { look: 'a' } });
    expect(reads()).toHaveLength(1);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

it('reads the folder once when the full message brings relative pictures after a first page without them', async () => {
  const { model, t, db, data } = await fixtureModel({ route: 'inbox', realPending: true, pathBrowse: 'available', operationEpoch: 'e1',
    ownerResponds: call => call.command !== 'history.read' && call.command !== 'thread.get', configure: db => { db.replies = [ask('one', 'north')]; } });
  const host = document.createElement('div'); document.body.append(host);
  const fullMessage = () => [...host.querySelectorAll<HTMLButtonElement>('.qdetail button')].find(button => button.textContent === model.t.value('convo.fullMessage'));
  try {
    const first = asked(t, 'history.read', 'node_id', 'one');
    await act(async () => { render(<OverlayHost><HeldInbox model={model} /></OverlayHost>, host); await settle(t, db); });
    await until(host, () => !!fullMessage(), async () => { t.okRaw((await first).id, { node_id: 'one', kind: 'user', text: 'Which one?', next_cursor: 'rest' }); });
    expect(picturePaths(host)).toEqual([]);
    const rest = t.request('history.read', call => (call.args as { cursor?: string }).cursor === 'rest');
    const north = asked(t, 'thread.get', 'thread_id', 'north');
    await act(async () => { fullMessage()!.click(); });
    await act(async () => { t.okRaw((await rest).id, { node_id: 'one', kind: 'user', text: '\n\n![A list](design/a.png)\n\n![B large date](design/b.png)' }); });
    await until(host, () => picturePaths(host).length === 2, async () => { t.okRaw((await north).id, { thread_id: 'north', title: 'North', cwd: '/one' }); });
    expect(picturePaths(host)).toEqual(resolved('/one/design/a.png', '/one/design/b.png'));
    expect(t.calls('thread.get').filter(call => (call.args as { thread_id?: string }).thread_id === 'north')).toHaveLength(1);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

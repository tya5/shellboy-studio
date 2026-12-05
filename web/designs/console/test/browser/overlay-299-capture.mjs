// Against the owned Vite fixture and a fresh Chrome CDP profile; see overlay-299.md.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { waitForCondition } from '../../../../test-support/wait-for-condition.mjs';

const [port, output, phaseOnly] = process.argv.slice(2);
if (phaseOnly && !['before', 'after'].includes(phaseOnly)) throw Error('Expected before or after');
const origin = 'http://127.0.0.1:4489';
const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(tab => tab.type === 'page');
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});
let id = 0;
const pending = new Map();
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  pending.get(message.id)?.(message);
  pending.delete(message.id);
};
async function send(method, params = {}) {
  const current = ++id;
  const response = await new Promise((resolve, reject) => {
    const watchdog = AbortSignal.timeout(7000);
    const onTimeout = () => {
      pending.delete(current);
      reject(Error(`Chrome did not answer ${method}`));
    };
    watchdog.addEventListener('abort', onTimeout, { once: true });
    pending.set(current, message => { watchdog.removeEventListener('abort', onTimeout); resolve(message); });
    socket.send(JSON.stringify({ id: current, method, params }));
  });
  if (response.error) throw Error(JSON.stringify(response.error));
  return response.result;
}
async function evaluate(expression) {
  const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
  return response.result.value;
}
const observe = (label, expression) => waitForCondition(label, () => evaluate(expression), { timeout: 7000 });
async function clickCaptureInput() {
  const point = await observe('hit-tested menu input', `(() => {
    const node = document.querySelector('[data-capture-input]');
    if (!node) return;
    const rect = node.getBoundingClientRect();
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    if (node.contains(document.elementFromPoint(x, y))) return {x, y};
  })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
}
try {
  for (const width of [1440, 390]) for (const action of ['tags', 'parent', 'rename']) for (const after of [false, true]) {
    const placement = after ? 'after' : 'before';
    if (phaseOnly && phaseOnly !== placement) continue;
    const phase = `${action}-${placement}`;
    const url = `${origin}/designs/console/test/browser/overlay-299-mock.html?lang=ja&width=${width}&phase=${phase}#/conversation/lead`;
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width === 390 });
    await send('Page.navigate', { url });
    await observe('matched Japanese fixture', `location.href === ${JSON.stringify(url)} && document.documentElement.lang === 'ja' && document.body?.dataset.ready === 'true'`);
    await evaluate(`void overlay299(${JSON.stringify(action)}, ${after}, true)`);
    await clickCaptureInput();
    await clickCaptureInput();
    await observe(phase, `document.body.dataset.capture === ${JSON.stringify(phase)}`);
    const state = await evaluate(`(() => {
      const modal = document.querySelector('dialog:modal');
      return { modal: !!modal, picker: !!modal?.matches('[data-picker-sheet]'), rows: !!modal?.querySelector('[data-picker-result]') };
    })()`);
    assert.deepEqual(state, { modal: after || action === 'rename', picker: after && action === 'parent', rows: after && action === 'parent' });
    if (after && action === 'tags') {
      // Keyboard modality makes the actual focused outline measurable.
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
      await observe('visible keyboard focus on the tag input', `document.activeElement === document.querySelector('dialog:modal input') && document.activeElement.matches(':focus-visible')`);
      assert.deepEqual(await evaluate(`(() => {
        const field = document.activeElement.closest('.form-field-root');
        if (!field) return ['no Field focus owner'];
        const rect = field.getBoundingClientRect(), style = getComputedStyle(field);
        const stroke = parseFloat(style.outlineWidth), outset = stroke + parseFloat(style.outlineOffset);
        if (stroke <= 0 || style.outlineStyle === 'none') return ['no visible outline'];
        const clipping = [];
        for (let owner = field.parentElement; owner; owner = owner.parentElement) {
          const css = getComputedStyle(owner), bounds = owner.getBoundingClientRect();
          const left = bounds.left + owner.clientLeft, top = bounds.top + owner.clientTop;
          if ((css.overflowX !== 'visible' && (rect.left - outset < left || rect.right + outset > left + owner.clientWidth)) ||
              (css.overflowY !== 'visible' && (rect.top - outset < top || rect.bottom + outset > top + owner.clientHeight))) clipping.push(owner.className);
          if (owner.matches('dialog:modal')) break;
        }
        return clipping;
      })()`), [], 'the focus outline fits in every clipping ancestor of the tag field');
    }
    await evaluate('document.fonts.ready.then(() => true)');
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(output, `ja-${width}-${phase}.png`), Buffer.from(data, 'base64'));
    console.log(`JA ${width} ${phase}`);
  }
} finally {
  socket.close();
}

import assert from 'node:assert/strict';
import { runWitness } from './run-witness.mjs';

await runWitness(process.argv[2], async ({ origin, call, evaluate, until }) => {
 const url = `${origin}/designs/console/test/browser/button-reason-fixture.html`;
 assert((await fetch(url)).ok, 'Vite serves the Button reason fixture');
 await call('Page.navigate', { url });
 const button = `document.querySelector('button[aria-label="Refresh"]')`;
 await until('Refresh control mounted', () => evaluate(`!!${button}`));
 const key = async (key, windowsVirtualKeyCode) => {
  for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode, ...(type === 'keyDown' && key === 'Enter' ? { text: '\r' } : {}) });
 };
 const bubbles = () => evaluate(`[...document.querySelectorAll(':popover-open')].map(node => node.textContent)`);
 await key('Tab', 9);
 assert(await evaluate(`document.activeElement === ${button}`));
 assert.deepEqual(await bubbles(), ['Refresh']);
 await key('Enter', 13);
 await until('pending reason exposed', () => evaluate(`${button}.getAttribute('aria-disabled') === 'true'`));
 assert(await evaluate(`document.activeElement === ${button} && !${button}.disabled`));
 assert.deepEqual(await bubbles(), ['Waiting for refresh']);
 assert(await evaluate(`document.getElementById(${button}.getAttribute('aria-describedby')).matches('[role="tooltip"]:popover-open')`));
 await key('Enter', 13);
 await key('Tab', 9);
 assert.deepEqual(await bubbles(), []);
 const point = await evaluate(`(() => { const r = ${button}.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
 await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
 assert.deepEqual(await bubbles(), ['Waiting for refresh']);
 for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
 assert.equal(await evaluate("document.querySelector('output').textContent"), '1');
 await evaluate("[...document.querySelectorAll('button')].find(node => node.textContent === 'Release fixture').click()");
 await until('Refresh re-enabled', () => evaluate(`!${button}.hasAttribute('aria-disabled')`));
 assert(await evaluate(`!${button}.hasAttribute('aria-describedby')`));
 assert.deepEqual(await bubbles(), ['Refresh']);
 console.log('Icon Button reason: keyboard focus, hover, description, and activation passed');
});

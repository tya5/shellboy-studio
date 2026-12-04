import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { launchChrome } from '../../../../../tools/chrome-pipe.mjs';
import { waitForCondition } from '../../../../test-support/wait-for-condition.mjs';

export async function runWitness(chromeBin, run) {
assert(chromeBin, 'Pass the installed Chrome binary');
const profile = await mkdtemp(join(tmpdir(), 'studio-thread-settings-'));
let vite, browser;
try {
 vite = await createServer({
  configFile: fileURLToPath(new URL('./vite.config.mjs', import.meta.url)),
  root: fileURLToPath(new URL('../../../../', import.meta.url)),
  server: { host: '127.0.0.1', port: 0, strictPort: true },
 });
 await vite.listen();
 const { port } = vite.httpServer.address();
 browser = launchChrome(chromeBin, profile);
 const { sessionId } = await browser.attachStartupPage();
 const call = (method, params = {}) => browser.call(method, params, sessionId);
 const until = (label, observe) => waitForCondition(label, () => {
  browser.check();
  return observe();
 }, { timeout: 12_000, interval: 100 });
 const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value};
 await call('Page.enable');
 await run({ origin: `http://127.0.0.1:${port}`, call, evaluate, until });
} finally {
 try {
  const chrome = await browser?.close();
  if (chrome && !chrome.stderrComplete) console.error(chrome.tail);
 } finally {
  try { await vite?.close(); } finally { await rm(profile, { recursive: true, force: true }); }
 }
}
}

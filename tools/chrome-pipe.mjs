// Chrome's inherited DevTools pipe: fd 3 to Chrome, fd 4 from Chrome.
import { spawn } from 'node:child_process';
import { finished } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';

// The witness carries fixture WebSocket JSON and rendered text, not binary CDP payloads.
const MAX_FRAME_CODE_UNITS = 8 * 1024 * 1024;

export function launchChrome(chromeBin, profile, onEvent = () => {}) {
  const browser = spawn(chromeBin, [
    '--headless', '--window-size=1440,960', '--lang=en-US', '--no-first-run', '--no-default-browser-check',
    '--use-mock-keychain', '--password-store=basic', '--disable-background-networking', '--disable-extensions', '--no-proxy-server',
    '--remote-debugging-pipe', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  const [, , stderr, input, output] = browser.stdio;
  const pending = new Map();
  let next = 0;
  let failure;
  let startup;
  let tail = '';
  let frame = '';
  const status = () => browser.pid ? (browser.exitCode ?? browser.signalCode ?? 'running') : 'not started';
  const fail = error => {
    failure ??= error;
    startup?.reject(failure);
    for (const { reject } of pending.values()) reject(failure);
  };
  let signalError;
  const signal = name => {
    signalError = undefined;
    try { browser.kill(name); }
    catch (error) { signalError = error; }
  };
  const exited = new Promise(resolve => {
    browser.on('error', error => {
      fail(error);
      if (!browser.pid) resolve();
      else signalError = error;
    });
    browser.once('exit', () => { fail(new Error(`Chrome exited (${status()})`)); resolve(); });
  });
  stderr.setEncoding('utf8');
  stderr.on('data', text => { tail = (tail + text).slice(-8192); });
  const stderrDrained = finished(stderr, { writable: false }).then(
    () => true,
    error => { fail(error); return false; },
  );
  input.on('error', fail);
  output.on('error', fail);
  output.on('end', () => fail(new Error('Chrome closed the DevTools pipe')));
  output.setEncoding('utf8');
  output.on('data', text => {
    if (failure) return;
    try {
      frame += text;
      let end;
      while ((end = frame.indexOf('\0')) !== -1) {
        if (end > MAX_FRAME_CODE_UNITS) throw new Error('Oversized DevTools pipe frame');
        const response = JSON.parse(frame.slice(0, end));
        frame = frame.slice(end + 1);
        if (response.id !== undefined) pending.get(response.id)?.resolve(response);
        else {
          startup?.observe(response);
          onEvent(response);
        }
      }
      // Keep malformed or unterminated output from growing without bound.
      if (frame.length > MAX_FRAME_CODE_UNITS) throw new Error('Oversized DevTools pipe frame');
    } catch (error) { fail(error); }
  });

  async function request(method, params, sessionId, watchdog) {
    if (failure) throw failure;
    const timedOut = new Error(`${method}: no DevTools response`);
    if (watchdog.aborted) throw timedOut;
    const id = ++next;
    let onTimeout;
    try {
      const response = await new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        onTimeout = () => reject(timedOut);
        watchdog.addEventListener('abort', onTimeout, { once: true });
        input.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
      });
      if (response.error) throw new Error(`${method}: ${response.error.message}`);
      return response.result;
    } finally {
      watchdog.removeEventListener('abort', onTimeout);
      pending.delete(id);
    }
  }

  function call(method, params = {}, sessionId) {
    return request(method, params, sessionId, AbortSignal.timeout(5000));
  }

  async function attachStartupPage() {
    const watchdog = AbortSignal.timeout(15_000);
    let onTimeout;
    const page = new Promise((resolve, reject) => {
      startup = {
        reject,
        observe({ method, params }) {
          if (!['Target.targetCreated', 'Target.targetInfoChanged'].includes(method)) return;
          const { type, url, targetId } = params.targetInfo;
          if (type === 'page' && url === 'about:blank') resolve(targetId);
        },
      };
      onTimeout = () => reject(new Error('Chrome did not report its startup page'));
      watchdog.addEventListener('abort', onTimeout, { once: true });
    });
    try {
      // Subscribe before discovery, which also reports already-created targets.
      const [, targetId] = await Promise.all([
        request('Target.setDiscoverTargets', { discover: true }, undefined, watchdog),
        page,
      ]);
      return await request('Target.attachToTarget', { targetId, flatten: true }, undefined, watchdog);
    } finally {
      startup = undefined;
      watchdog.removeEventListener('abort', onTimeout);
    }
  }

  return {
    attachStartupPage,
    call,
    check() { if (failure) throw failure; },
    status,
    async close() {
      const watchdog = new AbortController();
      if (status() === 'running') signal('SIGTERM');
      // Exit and stderr EOF share one deadline: a descendant can hold stderr open.
      const stderrComplete = await Promise.race([
        exited.then(() => stderrDrained),
        delay(3000, false, { signal: watchdog.signal }),
      ]);
      watchdog.abort();
      input.destroy();
      output.destroy();
      if (!stderrComplete) stderr.destroy();
      if (status() === 'running') {
        signal('SIGKILL');
        // A false kill result without an error can mean exit is already queued.
        if (!signalError) await exited;
      }
      const outcome = signalError && status() === 'running'
        ? `SIGKILL delivery failed (${signalError.code ?? signalError.message}); exit not observed`
        : status();
      return { outcome, tail, stderrComplete };
    },
  };
}

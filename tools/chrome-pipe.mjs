// Chrome's inherited DevTools pipe: fd 3 to Chrome, fd 4 from Chrome.
import { spawn } from 'node:child_process';
import { finished } from 'node:stream/promises';

// The witness carries fixture WebSocket JSON and rendered text, not binary CDP payloads.
const MAX_FRAME_CODE_UNITS = 8 * 1024 * 1024;

/** `extraArgs` follow the standard flags; a caller that states a device (a mouse on a runner that has none) passes its own. */
export function launchChrome(chromeBin, profile, onEvent, watchdog, onFailure, extraArgs = []) {
  const browser = spawn(chromeBin, [
    '--headless', '--window-size=1440,960', '--lang=en-US', '--no-first-run', '--no-default-browser-check',
    '--use-mock-keychain', '--password-store=basic', '--disable-background-networking', '--disable-extensions', '--no-proxy-server',
    '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-startup-window', ...extraArgs,
  ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  const [, , stderr, input, output] = browser.stdio;
  const pending = new Map();
  let next = 0;
  let failure;
  let tail = '';
  let frame = '';
  const status = () => browser.pid ? (browser.exitCode ?? browser.signalCode ?? 'running') : 'not started';
  const fail = error => {
    if (failure) return;
    failure = error;
    for (const { reject } of pending.values()) reject(failure);
    onFailure?.(failure);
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
          onEvent(response);
        }
      }
      // Keep malformed or unterminated output from growing without bound.
      if (frame.length > MAX_FRAME_CODE_UNITS) throw new Error('Oversized DevTools pipe frame');
    } catch (error) { fail(error); }
  });

  async function request(method, params, sessionId) {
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
    return request(method, params, sessionId);
  }

  async function attachStartupPage() {
    // Own the page by its creation receipt, not a discovery event or a transient URL.
    const { targetId } = await request('Target.createTarget', { url: 'about:blank' }, undefined);
    const target = await request('Target.attachToTarget', { targetId, flatten: true }, undefined);
    const { userAgent } = await request('Browser.getVersion', {}, undefined);
    await request('Network.setUserAgentOverride', { userAgent, acceptLanguage: 'en-US' }, target.sessionId);
    return target;
  }

  return {
    attachStartupPage,
    call,
    check() { if (failure) throw failure; },
    status,
    async close() {
      if (status() === 'running') signal('SIGTERM');
      const stderrComplete = await new Promise(resolve => {
        const abort = () => resolve(false);
        if (watchdog.aborted) return abort();
        watchdog.addEventListener('abort', abort, { once: true });
        exited.then(() => stderrDrained).then(complete => {
          watchdog.removeEventListener('abort', abort);
          resolve(complete);
        });
      });
      input.destroy();
      output.destroy();
      if (!stderrComplete) stderr.destroy();
      if (status() === 'running') {
        signal('SIGKILL');
        // The enclosing runner retires the entire group at expiry. Do not
        // wait again after the budget has expired.
        browser.unref();
      }
      const outcome = signalError && status() === 'running'
        ? `SIGKILL delivery failed (${signalError.code ?? signalError.message}); exit not observed`
        : status();
      return { outcome, tail, stderrComplete };
    },
  };
}

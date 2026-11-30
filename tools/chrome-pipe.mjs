// Chrome's inherited DevTools pipe: fd 3 to Chrome, fd 4 from Chrome.
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { finished } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';

// The witness carries fixture WebSocket JSON and rendered text, not binary CDP payloads.
const MAX_FRAME_CODE_UNITS = 8 * 1024 * 1024;

export function launchChrome(chromeBin, profile, onEvent = () => {}) {
  const browser = spawn(chromeBin, [
    '--headless', '--window-size=1440,960', '--lang=en-US', '--no-first-run', '--no-default-browser-check',
    '--use-mock-keychain', '--password-store=basic', '--disable-background-networking', '--disable-extensions', '--no-proxy-server',
    '--remote-debugging-pipe', '--no-startup-window', `--user-data-dir=${profile}`,
  ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  const [, , stderr, input, output] = browser.stdio;
  const pending = new Map();
  let next = 0;
  let failure;
  let tail = '';
  let frame = '';
  const status = () => browser.pid ? (browser.exitCode ?? browser.signalCode ?? 'running') : 'not started';
  const fail = error => {
    failure ??= error;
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
        else onEvent(response);
      }
      // Keep malformed or unterminated output from growing without bound.
      if (frame.length > MAX_FRAME_CODE_UNITS) throw new Error('Oversized DevTools pipe frame');
    } catch (error) { fail(error); }
  });

  async function call(method, params = {}, sessionId, deadline = performance.now() + 5000) {
    if (failure) throw failure;
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw new Error(`${method}: no DevTools response before deadline`);
    const id = ++next;
    const timer = new AbortController();
    try {
      const response = await Promise.race([
        new Promise((resolve, reject) => {
          pending.set(id, { resolve, reject });
          input.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
        }),
        delay(remaining, null, { ref: false, signal: timer.signal }),
      ]);
      if (!response || response.error) throw new Error(`${method}: ${response?.error.message ?? 'no DevTools response'}`);
      return response.result;
    } finally {
      timer.abort();
      pending.delete(id);
    }
  }

  return {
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

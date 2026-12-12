// macOS/Chromium acceptance: CORE STUDIO CHROME CAPTURE_DIR.
// Build STUDIO using the fixture-only enrolled-witness-vite.ts asset config.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { launchChrome } from "../../tools/chrome-pipe.mjs";

const [core, studio, chrome, captures] = process.argv.slice(2).map(arg => resolve(arg));
assert(captures, "usage: CORE STUDIO CHROME CAPTURE_DIR");
const root = await mkdtemp("/tmp/sb427-");
const children = [];
const limit = AbortSignal.timeout(60_000);
let browser;
function start(program, args, cwd) {
  const child = spawn(program, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  return child;
}
async function line(stream, until) {
  const reader = createInterface({ input: stream });
  const stop = () => reader.close();
  limit.addEventListener("abort", stop, { once: true });
  try {
    for await (const line of reader) if (until(line)) return line;
    throw Error("readiness line not received");
  } finally { limit.removeEventListener("abort", stop); reader.close(); }
}
async function pair(name, args) {
  const cwd = join(root, name), data = join(cwd, "data"), config = join(cwd, "studio");
  await mkdir(cwd);
  const coreConfig = join(cwd, "config.toml");
  await writeFile(coreConfig, "default_connection='fixture'\n[connections.fixture]\nkind='agent'\nhandler.command=['/usr/bin/false']\n");
  const owner = start(core, ["--data-dir", data, "--config", coreConfig, "serve"], cwd);
  await line(owner.stdout, value => JSON.parse(value).event === "ready");
  const call = (...args) => JSON.parse(execFileSync(core, ["--data-dir", data, ...args], { cwd, encoding: "utf8", timeout: 10_000 })).result;
  const id = call("thread", "create").thread_id;
  call("thread", "set", "--thread", id, "--title", `Owner ${name} sample`);
  call("message", "send", "--thread", id, "--text", `Owner ${name} saved message`);
  const bridge = start(studio, ["--listen", "127.0.0.1:0", "--config-dir", config, "--data-dir", data, ...args], cwd);
  const origin = (await line(bridge.stdout, value => value.startsWith("open "))).split(" ")[1].slice(0, -1);
  const token = await readFile(join(config, "token"), "utf8");
  return { origin, token, id };
}
async function post(origin, path, value = {}, cookie) {
  const response = await fetch(origin + path, { method: "POST", headers: { origin, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(value), signal: limit });
  assert(response.ok, `disposable bridge ${path} returned ${response.status}`);
  return response;
}
try {
  const b = await pair("B", ["--enrolled-read-issuer"]);
  const a = await pair("A", ["--enrolled-read-upstream", b.origin]);
  const cookie = (await post(b.origin, "/auth", { token: b.token })).headers.get("set-cookie").split(";")[0];
  const code = await (await post(b.origin, "/enrolled-read/issue", {}, cookie)).json();
  browser = launchChrome(chrome, join(root, "chrome"), () => {}, limit);
  const { sessionId } = await browser.attachStartupPage();
  const cdp = (method, params) => browser.call(method, params, sessionId);
  async function evalPage(expression) {
    const result = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    assert(!result.exceptionDetails, result.exceptionDetails?.exception?.description);
    return result.result.value;
  }
  async function waitFor(check) {
    await evalPage(`new Promise(resolve => {
      const observe = () => { if (${check}) { observer.disconnect(); window.removeEventListener('fixture-held', observe); window.removeEventListener('fixture-local-accepted', observe); resolve(true); } };
      const observer = new MutationObserver(observe);
      observer.observe(document, { childList:true, characterData:true, attributes:true, subtree:true });
      window.addEventListener('fixture-held', observe);
      window.addEventListener('fixture-local-accepted', observe);
      observe();
    })`);
  }
  const snap = async name => {
    const { data } = await cdp("Page.captureScreenshot", { format: "png" });
    await writeFile(join(captures, name), Buffer.from(data, "base64"));
  };
  await mkdir(captures, { recursive: true });
  await cdp("Page.enable");
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `{
    window.addEventListener('fixture-local-accepted', event => { window.acceptedLocalNode = event.detail; });
    window.armHold = true;
    const Base = WebSocket, descriptor = Object.getOwnPropertyDescriptor(Base.prototype, 'onmessage');
    // Hold the actual Core A response after browser receipt, before Studio consumes it.
    window.WebSocket = class extends Base {
      send(data) { const f = JSON.parse(data); if (window.armHold && f.command === 'history.window' && f.args?.thread_id === ${JSON.stringify(a.id)}) window.heldId = f.id; return super.send(data); }
      set onmessage(handler) { descriptor.set.call(this, !handler ? null : event => {
        const f = JSON.parse(event.data);
        if (window.armHold && f.t === 'result' && f.id === window.heldId) {
          window.armHold = false;
          window.heldA = event.data;
          window.releaseA = () => handler.call(this, event);
          window.dispatchEvent(new Event('fixture-held')); return;
        }
        handler.call(this, event);
      }); }
      get onmessage() { return descriptor.get.call(this); }
    };
  }` });
  await cdp("Page.navigate", { url: `${a.origin}/#token=${a.token}` });
  await waitFor(`document.querySelector('#owner-picker') && document.body.innerText.includes('Owner A sample')`);
  assert.equal(await evalPage(`fetch('/enrolled-read/connect', { method:'POST', headers:{'content-type':'application/json'}, body:${JSON.stringify(JSON.stringify(code))} }).then(r=>r.status)`), 204);
  await evalPage(`location.hash = '/conversation/${a.id}'`);
  await waitFor(`window.releaseA && document.querySelector('[data-composer-owner]')?.textContent === 'This Studio'`);
  await snap("studio-427-picker-local.png");
  const pick = value => evalPage(`{ const select = document.querySelector('#owner-picker'); select.value = ${JSON.stringify(value)}; select.dispatchEvent(new Event('change', { bubbles: true })); }`);
  await pick("remote");
  await waitFor(`document.querySelector('[data-remote-list]')?.innerText.includes('Owner B sample')`);
  await evalPage(`document.querySelector('[data-panel-row-id=${JSON.stringify(b.id)}] button').click()`);
  await waitFor(`document.querySelector('[data-remote-history]').innerText.includes('Owner B saved message') && document.querySelector('#composer').disabled`);
  assert(await evalPage(`window.heldA.includes('Owner A saved message')`));
  const node = await evalPage(`JSON.parse(window.heldA).response.result.items.find(row => row.excerpt === 'Owner A saved message')?.node_id`);
  assert(typeof node === 'string' && node.length > 0);
  assert.equal(await evalPage(`window.acceptedLocalNode === undefined`), true);
  await evalPage("window.releaseA()");
  await waitFor(`window.acceptedLocalNode === ${JSON.stringify(node)}`);
  assert(await evalPage(`document.querySelector('[data-remote-history]').innerText.includes('Owner B saved message') && !document.body.innerText.includes('Owner A saved message')`));
  assert.equal(await evalPage(`document.querySelector('[data-composer-owner]').textContent`), new URL(b.origin).host);
  await snap("studio-427-picker-remote.png");
  await pick("local");
  await waitFor(`!document.querySelector('[data-remote-owner]') && document.body.innerText.includes('Owner A saved message') && !document.body.innerText.includes('Owner B saved message')`);
  await pick("remote");
  await waitFor(`document.querySelector('[data-remote-list]')?.innerText.includes('Owner B sample')`);
  await evalPage(`document.querySelector('[data-panel-row-id=${JSON.stringify(b.id)}] button').click()`);
  await waitFor(`document.querySelector('[data-remote-history]').innerText.includes('Owner B saved message')`);
  await cdp("Emulation.setDeviceMetricsOverride", { width: 430, height: 820, deviceScaleFactor: 1, mobile: false });
  await waitFor(`document.querySelector('dialog#thread-sidebar')`);
  await evalPage(`document.querySelector('header .menu button').click()`);
  await waitFor(`document.querySelector('dialog#thread-sidebar[open]')`);
  await post(b.origin, "/enrolled-read/revoke", {}, cookie);
  await evalPage(`document.querySelector('[data-panel-row-id=${JSON.stringify(b.id)}] button').click()`);
  await waitFor(`document.querySelector('dialog#thread-sidebar:not([open])') && document.querySelector('[data-remote-history]')?.innerText.includes('Sign-in needed') && !document.body.innerText.includes('Owner B saved message') && !document.body.innerText.includes('Owner A saved message') && !document.querySelector('[data-remote-list]').innerText.includes('No threads yet.')`);
  await snap("studio-427-picker-revoked.png");
  console.log("1 Chromium owner-switch scenario passed");
} finally {
  await browser?.close();
  for (const child of children.reverse()) {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, "exit");
      child.kill();
      const watchdog = setTimeout(() => child.kill("SIGKILL"), 4000);
      await exit;
      clearTimeout(watchdog);
    }
  }
  await rm(root, { recursive: true, force: true });
}

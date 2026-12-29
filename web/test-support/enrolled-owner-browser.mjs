// macOS/Chromium acceptance: CORE STUDIO CHROME CAPTURE_DIR.
// Build STUDIO using the fixture-only enrolled-witness-vite.ts asset config.
import assert from "node:assert/strict";
import { withEnrolledPairs } from "./enrolled-browser-fixture.mjs";

await withEnrolledPairs({
  coreConfig: "default_connection='fixture'\n[connections.fixture]\nkind='agent'\nhandler.command=['/usr/bin/false']\n",
  seed({ name, call }) {
    const id = call("thread", "create").thread_id;
    call("thread", "set", "--thread", id, "--title", `Owner ${name} sample`);
    call("message", "send", "--thread", id, "--text", `Owner ${name} saved message`);
    return id;
  },
}, async ({ a, b, cookie, code, cdp, evalPage, snap, post }) => {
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
  await waitFor(`[...document.querySelectorAll('button')].some(button => button.getAttribute('aria-label') === ${JSON.stringify(`Expand ${new URL(b.origin).host}`)}) && document.body.innerText.includes('Owner A sample')`);
  assert.equal(await evalPage(`fetch('/enrolled-read/connect', { method:'POST', headers:{'content-type':'application/json'}, body:${JSON.stringify(JSON.stringify(code))} }).then(r=>r.status)`), 204);
  await evalPage(`location.hash = '/conversation/${a.id}'`);
  await waitFor(`window.releaseA && document.querySelector('[data-composer-owner]')?.textContent === 'This Studio'`);
  await snap("studio-442-sections-local.png");
  await evalPage(`[...document.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === ${JSON.stringify(`Expand ${new URL(b.origin).host}`)}).click()`);
  await waitFor(`document.querySelector(${JSON.stringify(`section[data-level="1"][aria-label="${new URL(b.origin).host}"]`)})?.innerText.includes('Owner B sample')`);
  await evalPage(`[...document.querySelectorAll('a.tree-link')].find(link => link.innerText.includes('Owner B sample')).click()`);
  await waitFor(`document.querySelector('.convo .scroll-frame .scroll').innerText.includes('Owner B saved message') && !document.querySelector('[data-conversation-composer]')`);
  assert(await evalPage(`window.heldA.includes('Owner A saved message')`));
  const node = await evalPage(`JSON.parse(window.heldA).response.result.items.find(row => row.excerpt === 'Owner A saved message')?.node_id`);
  assert(typeof node === 'string' && node.length > 0);
  assert.equal(await evalPage(`window.acceptedLocalNode === undefined`), true);
  await evalPage("window.releaseA()");
  await waitFor(`window.acceptedLocalNode === ${JSON.stringify(node)}`);
  assert(await evalPage(`document.querySelector('.convo .scroll-frame .scroll').innerText.includes('Owner B saved message') && !document.body.innerText.includes('Owner A saved message')`));
  assert.equal(await evalPage(`document.querySelector('[data-conversation-composer]') === null`), true);
  await snap("studio-442-sections-remote.png");
  await evalPage(`document.querySelector('a[href="#/conversation/${a.id}"]').click()`);
  await waitFor(`!!document.querySelector('[data-conversation-composer]') && document.body.innerText.includes('Owner A saved message') && !document.body.innerText.includes('Owner B saved message')`);
  await waitFor(`document.querySelector(${JSON.stringify(`section[data-level="1"][aria-label="${new URL(b.origin).host}"]`)})?.innerText.includes('Owner B sample')`);
  await evalPage(`[...document.querySelectorAll('a.tree-link')].find(link => link.innerText.includes('Owner B sample')).click()`);
  await waitFor(`document.querySelector('.convo .scroll-frame .scroll').innerText.includes('Owner B saved message')`);
  await cdp("Emulation.setDeviceMetricsOverride", { width: 430, height: 820, deviceScaleFactor: 1, mobile: false });
  await waitFor(`document.querySelector('dialog#thread-sidebar')`);
  await evalPage(`document.querySelector('header .menu button').click()`);
  await waitFor(`document.querySelector('dialog#thread-sidebar[open]')`);
  const drawer = `document.querySelector('dialog#thread-sidebar[open]')`;
  const expandRemote = `[...${drawer}.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === ${JSON.stringify(`Expand ${new URL(b.origin).host}`)})`;
  const remoteRow = `[...(${drawer}?.querySelectorAll('a.tree-link') ?? [])].find(link => link.innerText.includes('Owner B sample'))`;
  await evalPage(`${expandRemote}.click()`);
  await waitFor(`${remoteRow}?.innerText.includes('Owner B sample')`);
  await post(b.origin, "/enrolled-read/revoke", {}, cookie);
  await evalPage(`${remoteRow}.click()`);
  await waitFor(`document.querySelector('dialog#thread-sidebar:not([open])') && document.querySelector('main header [data-owner-state]')?.textContent.includes('Sign-in needed') && !document.body.innerText.includes('Owner B saved message') && !document.body.innerText.includes('Owner A saved message')`);
  await snap("studio-442-sections-revoked.png");
  await evalPage(`document.querySelector('header .menu button').click()`);
  const remoteList = `${drawer}?.querySelector(${JSON.stringify(`section[data-level="1"][aria-label="${new URL(b.origin).host}"]`)})`;
  await waitFor(`${remoteList}?.querySelector('[role="status"]')?.innerText.includes('Sign-in needed')`);
  assert.equal(await evalPage(`${remoteList}.innerText.includes('No threads yet.')`), false);
  console.log("1 Chromium owner sections scenario passed");
});

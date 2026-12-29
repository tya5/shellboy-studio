// macOS/Chromium acceptance: CORE STUDIO CHROME CAPTURE_DIR.
// Uses production Studio assets and only disposable loopback owners.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { withEnrolledPairs } from "./enrolled-browser-fixture.mjs";

const prompted = new Set();
const mock = createServer(async (request, response) => {
  if (request.method === "GET") {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ object: "list", data: [{ id: "mock", object: "model" }] }));
    return;
  }
  let body = "";
  for await (const chunk of request) body += chunk;
  const name = ["A", "B"].find(value => !prompted.has(value) && body.includes(`Seed duty ${value}`));
  if (name) prompted.add(name);
  const output = name ? [{ type: "function_call", status: "completed", call_id: `ask-${name}`, name: "shell",
    arguments: JSON.stringify({ command: `shellboy message ask --to human --text 'Saved question ${name}'` }) }]
    : [{ id: "m", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "Seeded" }] }];
  response.setHeader("content-type", "text/event-stream");
  response.end(`data: ${JSON.stringify({ type: "response.completed", response: { id: "r", status: "completed", output, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } })}\n\n`);
});
try {
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  await withEnrolledPairs({
    coreConfig: `default_connection = "local"\ndefault_model = "mock"\n[connections.local]\nbase_url = "http://127.0.0.1:${mock.address().port}/v1"\n`,
    async seed({ name, call, callAsync }) {
      const id = call("thread", "create").thread_id;
      call("thread", "set", "--thread", id, "--title", `Owner ${name} duty`);
      const { run_id } = call("message", "send", "--thread", id, "--text", `Seed duty ${name}`);
      assert(run_id, `seed ${name} must return a Run`);
      const ended = await callAsync("wait", "--conditions-json", JSON.stringify([{ type: "run_ended", run_id }]), "--timeout-ms", "60000");
      assert(ended.status === "satisfied" && ended.matched.some(match => match.type === "run_ended" && match.run_id === run_id),
        `seed Run ${name} did not end`);
      const saved = call("message", "list", "--awaiting", "--asked-by-thread", id, "--to", "human").items;
      assert(saved.some(request => request.message_id && request.excerpt === `Saved question ${name}`),
        `seed Run ${name} did not save its named human request`);
      return id;
    },
  }, async ({ a, b, code, cdp, evalPage, snap, limit }) => {
    async function waitFor(check) {
      await evalPage(`new Promise(resolve => {
        const observe = () => { if (${check}) { observer.disconnect(); resolve(true); } };
        const observer = new MutationObserver(observe);
        observer.observe(document, { childList:true, characterData:true, attributes:true, subtree:true });
        observe();
      })`);
    }
    await cdp("Page.enable");
    await cdp("Page.navigate", { url: `${a.origin}/#token=${a.token}` });
    await waitFor(`[...document.querySelectorAll('button')].some(button => button.getAttribute('aria-label') === ${JSON.stringify(`Expand ${new URL(b.origin).host}`)})`);
    assert.equal(await evalPage(`fetch('/enrolled-read/connect', { method:'POST', headers:{'content-type':'application/json'}, body:${JSON.stringify(JSON.stringify(code))} }).then(r=>r.status)`), 204);
    const group = `document.querySelector('section[aria-label="Awaiting you"]')`;
    const expand = `${group}?.querySelector('button[aria-expanded="false"]')`;
    await waitFor(expand);
    await evalPage(`${expand}.click()`);
    const area = label => `${group}?.querySelector('section[aria-label=' + JSON.stringify(${JSON.stringify(label)}) + ']')`;
    const remoteLabel = new URL(b.origin).host;
    const local = area('This Studio'), remote = area(remoteLabel);
    await waitFor(`${local}?.innerText.includes('Owner A duty') && ${remote}?.innerText.includes('Owner B duty')`);
    assert(await evalPage(`${local}.querySelector('[data-panel-row-id]').innerText.includes('This Studio') && ${remote}.querySelector('[data-panel-row-id]').innerText.includes(${JSON.stringify(remoteLabel)})`));
    await snap("studio-434-both.png");
    await evalPage(`${remote}.querySelector('[data-panel-row-trigger]').click()`);
    await waitFor(`document.querySelector('section.view[aria-label="Owner B duty"] .convo .scroll-frame .scroll')?.innerText.includes('Saved question B') && !document.querySelector('[data-conversation-composer]')`);
    const stopped = once(b.bridge, "exit");
    b.bridge.kill();
    await Promise.race([stopped, once(limit, "abort").then(() => { throw Error("B did not stop"); })]);
    await evalPage(`[...${remote}.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === ${JSON.stringify(`Refresh ${remoteLabel}`)}).click()`);
    await waitFor(`${remote}?.querySelector('[role="status"]')?.textContent.includes('Unavailable')`);
    assert(await evalPage(`${local}.innerText.includes('Owner A duty') && ${remote}.innerText.includes('Owner B duty') && !${remote}.querySelector('[data-panel-row-trigger]')`));
    await snap("studio-434-b-unavailable.png");
    await evalPage(`${local}.querySelector('[data-panel-row-trigger]').click()`);
    await waitFor(`document.querySelector('[data-composer-owner]')?.textContent === 'This Studio' && document.querySelector('[data-conversation-panel]')?.innerText.includes('Saved question A')`);
    console.log("1 browser scenario passed: qualified awaiting rows, B History and independent B loss");
  });
} finally {
  mock.closeAllConnections();
  mock.close();
}

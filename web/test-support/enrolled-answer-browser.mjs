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
  const name = ["A", "B", "other B"].find(value => !prompted.has(value) && body.includes(`Seed duty ${value}`));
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
      async function question(name) {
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
        return { thread: id, question: saved.find(request => request.excerpt === `Saved question ${name}`).message_id };
      }
      const primary = await question(name);
      return { ...primary, second: name === "B" ? await question("other B") : undefined };
    },
  }, async ({ a, b, code, cookie, cdp, evalPage, post, snap }) => {
    const endpoint = new URL(b.origin).host;
    const connect = value => evalPage(`fetch('/enrolled-read/connect', {method:'POST',headers:{'content-type':'application/json'},body:${JSON.stringify(JSON.stringify(value))}}).then(r=>r.status)`);
    const waitFor = check => evalPage(`new Promise(resolve => {
      const test = () => { if (${check}) { observer.disconnect(); resolve(true); } };
      const observer = new MutationObserver(test);
      observer.observe(document, {childList:true, characterData:true, subtree:true, attributes:true});
      test();
    })`);
    const inbox = `document.querySelector('[data-enrolled-inbox]')`;
    const includes = text => `${inbox}?.innerText.includes(${JSON.stringify(text)})`;
    const click = text => evalPage(`[...${inbox}.querySelectorAll('button')].find(b=>b.textContent.trim() === ${JSON.stringify(text)}).click()`);
    await cdp("Page.enable");
    await cdp("Page.navigate", {url: `${a.origin}/#token=${a.token}`});
    const inboxLink = `document.querySelector('a[href="#/inbox"]')`;
    await waitFor(inboxLink);
    await evalPage(`${inboxLink}.click()`);
    const summary = `[...document.querySelectorAll('summary')].find(s=>s.textContent === ${JSON.stringify(`Inbox on ${endpoint}`)})`;
    await waitFor(summary);
    assert.equal(await connect(code), 204);
    await evalPage(`${summary}.click()`);
    await waitFor(includes("Read only"));
    assert.equal(await evalPage(`${inbox}.querySelector('textarea') === null`), true);
    await post(b.origin, "/enrolled-read/revoke", {}, cookie);
    const answerCode = await (await post(b.origin, "/enrolled-read/issue-answer", {}, cookie)).json();
    assert.equal(await connect(answerCode), 204);
    await click("Refresh");
    await waitFor(includes("Saved question B"));
    assert.equal(await evalPage(includes("Saved question A")), false);
    const questionRow = text => `[...${inbox}.querySelectorAll('button.qitem')].find(b=>b.lastElementChild?.textContent === ${JSON.stringify(text)})`;
    await evalPage(`${questionRow("Saved question B")}.click()`);
    await waitFor(`${inbox}.querySelector('textarea')`);
    assert.equal(await evalPage(`${inbox}.querySelector('label').textContent`), `Answer to ${endpoint}`);
    // Lose the browser acknowledgement after the real relay has produced it.
    await evalPage(`{
      const original = window.fetch;
      window.fetch = async (...args) => {
        const result = await original(...args);
        if (args[0] === '/enrolled-read/answer') {
          window.fetch = original;
          const saved = await result.json();
          window.answerWasSaved = saved.state === 'ready' && saved.result === 'answered';
          throw new TypeError('Disposable lost acknowledgement');
        }
        return result;
      };
      const editor = ${inbox}.querySelector('textarea');
      editor.value = 'Answer from laptop';
      editor.dispatchEvent(new Event('input', {bubbles:true}));
    }`);
    await click("Send answer");
    await waitFor(includes("Answer not confirmed"));
    assert.equal(await evalPage(`window.answerWasSaved`), true);
    const exact = b.call("message", "get", "--message", b.id.question);
    assert.equal(exact.reply.state, "replied");
    assert(exact.reply.node_id);
    assert.equal(a.call("message", "get", "--message", a.id.question).reply.state, "pending");
    assert.equal(await evalPage(`[...${inbox}.querySelectorAll('button')].find(b=>b.textContent.trim()==='Send answer').disabled`), true);
    await click("Refresh");
    await waitFor(`!(${questionRow("Saved question B")}) && ${questionRow("Saved question other B")}`);
    await evalPage(`${questionRow("Saved question other B")}.click()`);
    await waitFor(`${inbox}.querySelector('textarea') && ${questionRow("Saved question other B")}?.getAttribute('aria-current') === 'true'`);
    await click("Check answer");
    await waitFor(includes(`Answered on ${endpoint}`));
    assert.equal(b.call("message", "get", "--message", b.id.question).reply.node_id, exact.reply.node_id);
    assert.equal(b.call("message", "get", "--message", b.id.second.question).reply.state, "pending");
    await snap("studio-443-answered.png");
    // Lose a second acknowledgement and revoke before the person checks it.
    await evalPage(`{
      const original = window.fetch;
      window.fetch = async (...args) => {
        const result = await original(...args);
        if (args[0] === '/enrolled-read/answer') { window.fetch = original; throw new TypeError('Disposable lost acknowledgement'); }
        return result;
      };
      const editor = ${inbox}.querySelector('textarea');
      editor.value = 'Second answer from laptop';
      editor.dispatchEvent(new Event('input', {bubbles:true}));
    }`);
    await click("Send answer");
    await waitFor(includes("Answer not confirmed"));
    await post(b.origin, "/enrolled-read/revoke", {}, cookie);
    await waitFor(`${inbox}.querySelector('button:not([disabled])')`);
    await click("Refresh");
    await waitFor(includes("Sign-in needed"));
    await waitFor(includes(`Verify the answer on ${endpoint}`));
    assert.equal(await evalPage(`${inbox}.querySelector('textarea') === null && !${inbox}.innerText.includes('Check answer')`), true);
    console.log("1 browser scenario passed: B approval, exact saved reply, lost acknowledgment, receipt-only recovery, and revocation");
  });
} finally {
  mock.closeAllConnections();
  mock.close();
}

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
  const name = ["A", "B", "other B", "third B"].find(value => !prompted.has(value) && body.includes(`Seed duty ${value}`));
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
      return { ...primary, second: name === "B" ? await question("other B") : undefined,
        third: name === "B" ? await question("third B") : undefined };
    },
  }, async ({ a, b, code, cookie, cdp, evalPage, post, snap }) => {
    const endpoint = new URL(b.origin).host;
    const connect = value => evalPage(`fetch('/enrolled-read/connect', {method:'POST',headers:{'content-type':'application/json'},body:${JSON.stringify(JSON.stringify(value))}}).then(r=>r.status)`);
    await cdp("Page.enable");
    await cdp("Page.navigate", {url: `${a.origin}/#token=${a.token}`});
    // Drive named controls through Chrome's accessibility tree. Wait on rendered
    // changes, with the fixture's outer watchdog bounding missing outcomes.
    await evalPage(`{
      window.renderRevision = 0;
      new MutationObserver(() => ++window.renderRevision).observe(document, {
        childList: true, characterData: true, subtree: true, attributes: true,
      });
    }`);
    const find = (nodes, role, name) => nodes.find(node => !node.ignored && node.role?.value === role && (typeof name === "string" ? node.name?.value === name : name.test(node.name?.value ?? "")));
    const within = (nodes, root) => {
      const byId = new Map(nodes.map(node => [node.nodeId, node]));
      const children = node => node ? [node, ...(node.childIds ?? []).flatMap(id => children(byId.get(id)))] : [];
      return children(root);
    };
    const inbox = nodes => within(nodes, find(nodes, "region", `Questions and answers on ${endpoint}`));
    const tree = async () => (await cdp("Accessibility.getFullAXTree")).nodes;
    const wait = async (name, lookup) => {
      try {
        for (;;) {
          const revision = await evalPage("window.renderRevision");
          const result = lookup(await tree());
          if (result) return result;
          await evalPage(`new Promise(resolve => {
            const observer = new MutationObserver(test);
            function test() { if (window.renderRevision !== ${revision}) { observer.disconnect(); resolve(true); } }
            observer.observe(document, {childList:true, characterData:true, subtree:true, attributes:true});
            test();
          })`);
        }
      } catch (error) { throw new Error(`Waiting for ${name}`, { cause: error }); }
    };
    const disabled = node => node?.properties?.some(prop => prop.name === "disabled" && prop.value.value);
    const use = async (node, functionDeclaration, args = []) => {
      const { object } = await cdp("DOM.resolveNode", { backendNodeId: node.backendDOMNodeId });
      const result = await cdp("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration,
        arguments: args.map(value => ({ value })), returnByValue: true, awaitPromise: true });
      assert(!result.exceptionDetails, result.exceptionDetails?.exception?.description);
      return result.result.value;
    };
    const click = async (role, name, scope = inbox) => {
      for (;;) {
        const node = await wait(name, nodes => {
          const candidate = find(scope(nodes), role, name);
          return candidate && !disabled(candidate) && candidate;
        });
        // A false result proves no action ran; CDP errors are not safe to replay.
        if (await use(node, `function () {
          if (!this.isConnected || this.disabled) return false;
          this.click();
          return true;
        }`)) return;
      }
    };
    const button = name => click("button", name);
    const foldName = open => {
      const action = `${open ? "Expand" : "Collapse"} Inbox on ${endpoint}`;
      return new RegExp(`^${action.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:,|$)`);
    };
    const toggleInbox = open => click("button", foldName(open), nodes => nodes);
    const question = name => `${endpoint} ${name}`;
    const outcome = (nodes, name) => within(nodes, find(inbox(nodes), "region", `Answer outcome: ${name}`));
    const status = (text, scope = inbox) => wait(text, nodes => find(scope(nodes), "StaticText", text));
    const editor = nodes => find(inbox(nodes), "textbox", `Answer to ${endpoint}`);
    const enter = async text => use(await wait("answer editor", nodes => {
      const node = editor(nodes);
      return node && !disabled(node) && node;
    }), "function (text) { this.value = text; this.dispatchEvent(new Event('input', { bubbles: true })); }", [text]);
    await click("link", "Inbox", nodes => nodes);
    await wait("enrolled Inbox disclosure", nodes => find(nodes, "button", `Expand Inbox on ${endpoint}`));
    assert.equal(await connect(code), 204);
    await click("button", `Expand Inbox on ${endpoint}`, nodes => nodes);
    await status("Read only");
    assert.equal(editor(await tree()), undefined);
    await post(b.origin, "/enrolled-read/revoke", {}, cookie);
    const answerCode = await (await post(b.origin, "/enrolled-read/issue-answer", {}, cookie)).json();
    assert.equal(await connect(answerCode), 204);
    await click("button", "Refresh", nodes => within(nodes, find(nodes, "region", `Inbox on ${endpoint}`)));
    const first = "Saved question B", second = "Saved question other B";
    const enrolledBand = nodes => within(nodes, find(nodes, "region", `Inbox on ${endpoint}`));
    const measureHeader = async open => use(await wait(`Inbox ${open ? "open" : "folded"} geometry`, nodes => {
      const band = enrolledBand(nodes);
      const fold = find(band, "button", foldName(!open));
      return fold && (!open || find(band, "button", "Refresh")) && fold;
    }), `function () {
      const header = this.closest("header");
      const measure = node => {
        const rect = node?.getBoundingClientRect();
        return rect?.width > 0 && rect.height > 0 ? { left: rect.left, right: rect.right } : null;
      };
      const count = this.querySelector('[data-stable-value="count"]');
      const refresh = [...header.querySelectorAll("button")].find(control => control.getAttribute("aria-label") === "Refresh");
      return { count: count?.innerText.trim() ? measure(count) : null, refresh: measure(refresh),
        chevron: measure(this.querySelector(".tgroup-chevron svg")) };
    }`);
    await wait(first, nodes => find(inbox(nodes), "button", question(first)));
    for (const [width, height, mobile] of [[1440, 900, false], [390, 844, true]]) {
      await cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile, deviceScaleFactor: 1 });
      await toggleInbox(false);
      const folded = await measureHeader(false);
      assert(folded.chevron && !folded.refresh, `${width}: folded band keeps its chevron without Refresh`);
      await toggleInbox(true);
      await wait(first, nodes => find(inbox(nodes), "button", question(first)));
      const expanded = await measureHeader(true);
      assert(expanded.count && expanded.refresh && expanded.chevron, `${width}: expanded header renders all three slots`);
      assert(expanded.count.right <= expanded.refresh.left && expanded.refresh.right <= expanded.chevron.left,
        `${width}: Refresh must render between the count and chevron`);
      assert(Math.abs(folded.chevron.right - expanded.chevron.right) < 0.5,
        `${width}: opening the band must not move its trailing chevron`);
    }
    await cdp("Emulation.clearDeviceMetricsOverride");
    await button(question(first));
    assert.equal(find(inbox(await tree()), "button", question("Saved question A")), undefined);

    // Lose the browser acknowledgement after the real relay has produced it.
    const loseAcknowledgment = () => evalPage(`{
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
    }`);
    await loseAcknowledgment();
    await enter("Answer from laptop");
    await button("Send answer");
    await status("Answer not confirmed", nodes => outcome(nodes, first));
    assert.equal(await evalPage("window.answerWasSaved"), true);
    const exact = b.call("message", "get", "--message", b.id.question);
    assert.equal(exact.reply.state, "replied");
    assert(exact.reply.node_id);
    assert.equal(a.call("message", "get", "--message", a.id.question).reply.state, "pending");
    await wait("saved question and editor leave without Refresh", nodes =>
      !find(inbox(nodes), "button", question(first)) && !editor(nodes) && find(inbox(nodes), "button", question(second)));
    await status("Answer not confirmed", nodes => outcome(nodes, first));
    await button(question(second));
    await enter("Second answer from laptop");
    await toggleInbox(false);
    await wait("Inbox closes", nodes => inbox(nodes).length === 0);
    await toggleInbox(true);
    await status("Answer not confirmed", nodes => outcome(nodes, first));
    await click("button", "Check answer", nodes => outcome(nodes, first));
    const firstOutcome = nodes => outcome(nodes, first);
    await status(`Answered on ${endpoint}: ${first}`, firstOutcome);
    assert.equal(find(firstOutcome(await tree()), "button", "Check answer"), undefined);
    await wait("the other editor keeps its unsent draft", nodes => editor(nodes)?.value?.value === "Second answer from laptop");
    assert.equal(outcome(await tree(), second).length, 0);
    assert.equal(b.call("message", "get", "--message", b.id.question).reply.node_id, exact.reply.node_id);
    assert.equal(b.call("message", "get", "--message", b.id.second.question).reply.state, "pending");
    await snap("studio-443-answered.png");
    await toggleInbox(false);
    await wait("Inbox closes after receipt", nodes => inbox(nodes).length === 0);
    await toggleInbox(true);
    await wait("second editor reopens without a settled outcome", nodes => editor(nodes) && firstOutcome(nodes).length === 0);

    await loseAcknowledgment();
    await button("Send answer");
    await status("Answer not confirmed", nodes => outcome(nodes, second));
    await post(b.origin, "/enrolled-read/revoke", {}, cookie);
    await status("Sign-in needed");
    const retired = nodes => within(nodes, find(inbox(nodes), "region", `Previous enrollment on ${endpoint}`));
    const verify = `Verify the answer on ${endpoint} from the previous enrollment.`;
    await status(verify, retired);
    const revoked = await tree();
    assert.equal(editor(revoked), undefined);
    assert.equal(find(inbox(revoked), "button", "Check answer"), undefined);
    const replacement = await (await post(b.origin, "/enrolled-read/issue-answer", {}, cookie)).json();
    assert.equal(await connect(replacement), 204);
    await click("button", "Refresh", nodes => within(nodes, find(nodes, "region", `Inbox on ${endpoint}`)));
    await button(question("Saved question third B"));
    await enter("Draft for the new enrollment");
    await status(verify, retired);
    assert.equal(find(inbox(await tree()), "button", "Check answer"), undefined);
    await click("button", "Dismiss", retired);
    await wait("old enrollment notice dismissed", nodes => retired(nodes).length === 0);
    assert.equal(editor(await tree())?.value?.value, "Draft for the new enrollment");
    assert.equal(b.call("message", "get", "--message", b.id.third.question).reply.state, "pending");
    console.log("1 browser scenario passed: receipt recovery, transient settlement, and retired-owner notice across re-enrollment");
  });
} finally {
  mock.closeAllConnections();
  mock.close();
}

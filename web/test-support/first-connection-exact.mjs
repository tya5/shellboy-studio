import assert from "node:assert/strict";
import { createServer } from "vite";
import WebSocket from "ws";

const [address, provider, kind] = process.argv.slice(2);
const vite = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true }, oxc: { jsx: { runtime: "automatic", importSource: "preact" } }, server: { middlewareMode: true, ws: false } });
let model;
try {
  const { ShellboyData, WebSocketTransport } = await vite.ssrLoadModule("/data/src/index.ts");
  const { RetainedBudget } = await vite.ssrLoadModule("/data/src/retained-budget.ts");
  const { AppModel, noPending } = await vite.ssrLoadModule("/ui-core/src/index.ts");
  const { signalArrival } = await vite.ssrLoadModule("/test-support/signal-arrival.ts");
  const { idleScheduler } = await vite.ssrLoadModule("/test-support/manual-scheduler.ts");
  const endpoint = `ws://${address}/ws`;
  const data = new ShellboyData({ ownerContext: { endpoint }, newId: () => crypto.randomUUID(), retainedBudget: new RetainedBudget(),
    connect: url => new WebSocketTransport({ url, createSocket: target => new WebSocket(target, { origin: `http://${address}` }) }),
    pageFiles: { request: fetch, download() { throw new Error("Unexpected download"); } },
  });
  model = new AppModel({ data, pending: noPending, scheduler: idleScheduler, nowMs: Date.now, offsetMinutes: () => 0 });
  model.start();
  await signalArrival(() => data.availability.value === "connected" ? true : undefined).promise;
  const read = async () => {
    const out = await data.operations.configGet();
    assert.equal(out.ok, true, JSON.stringify(out.error));
    return out.value.loaded.values;
  };
  assert.deepEqual(Object.keys((await read()).connections ?? {}), []);
  if (kind === "model") {
    const setup = model.setup;
    const save = async (name, replace = false, url = provider) => {
      await setup.readFile();
      setup.choose("local");
      setup.setBaseUrl(url);
      setup.setName(name);
      setup.setConfirmReplace(replace);
      await setup.runTest();
      assert.equal(setup.test.value.kind, "ok", JSON.stringify(setup.test.value));
      setup.setModel("mock-model");
      await setup.save();
      assert.equal(setup.saveState.value.kind, "saved", JSON.stringify(setup.saveState.value));
      return read();
    };
    const first = await save("first");
    assert.equal(first.default_connection, "first");
    assert.equal(first.default_model, "mock-model");
    assert.equal(first.connections.first.base_url, provider);
    const second = await save("second");
    assert.equal(second.connections.second.base_url, provider);
    assert.deepEqual(second.connections.first, first.connections.first);
    assert.equal(second.default_connection, "first");
    const replacementUrl = new URL("/replacement/v1", provider).href;
    const replacement = await save("first", true, replacementUrl);
    assert.equal(replacement.connections.first.base_url, replacementUrl);
    assert.equal(replacement.connections.second.base_url, provider);
  } else {
    const config = model.config;
    config.ensure();
    const stamp = await signalArrival(() => {
      const owner = config.agentDraftOwner();
      const hash = config.read.value.value?.file.contentHash;
      return owner && hash && config.agentWritable(hash) ? { owner, hash } : undefined;
    }).promise;
    const argv = ["shellboy-acp-client", "claude"];
    const saved = await config.saveAgent("external", argv, stamp.hash, true, stamp.owner);
    assert.equal(saved?.kind, "admitted", JSON.stringify(saved));
    const definition = (await read()).connections.external;
    assert.equal(definition.kind, "agent");
    assert.deepEqual(definition.handler.command, argv);
  }
} finally {
  model?.dispose();
  await vite.close();
}

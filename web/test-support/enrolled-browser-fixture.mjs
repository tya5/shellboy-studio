import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { launchChrome } from "../../tools/chrome-pipe.mjs";
import { removeBrowserScratch } from "./remove-browser-scratch.mjs";

const exec = promisify(execFile);

export async function withEnrolledPairs({ coreConfig, seed }, scenario) {
  const [core, studio, chrome, captures] = process.argv.slice(2).map(arg => resolve(arg));
  assert(captures, "usage: CORE STUDIO CHROME CAPTURE_DIR");
  const root = await mkdtemp("/tmp/sb-enrolled-");
  const children = [];
  const limit = AbortSignal.timeout(60_000);
  let browser;
  function start(program, args, cwd) {
    const child = spawn(program, args, { cwd, env: { ...process.env, PATH: `${dirname(core)}:${process.env.PATH}` }, stdio: ["ignore", "pipe", "inherit"] });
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
  async function pair(name, args, configText) {
    const cwd = join(root, name), data = join(cwd, "data"), config = join(cwd, "studio");
    await mkdir(cwd);
    const coreConfig = join(cwd, "config.toml");
    await writeFile(coreConfig, configText);
    const owner = start(core, ["--data-dir", data, "--config", coreConfig, "serve"], cwd);
    await line(owner.stdout, value => JSON.parse(value).event === "ready");
    owner.stdout.resume();
    const argsFor = args => ["--data-dir", data, "--config", coreConfig, ...args];
    const call = (...args) => JSON.parse(execFileSync(core, argsFor(args), { cwd, encoding: "utf8", timeout: 10_000 })).result;
    const id = await seed({ name, call, callAsync: async (...args) => JSON.parse((await exec(core, argsFor(args), { cwd, signal: limit })).stdout).result });
    const bridge = start(studio, ["--listen", "127.0.0.1:0", "--config-dir", config, "--data-dir", data, ...args], cwd);
    const origin = (await line(bridge.stdout, value => value.startsWith("open "))).split(" ")[1].slice(0, -1);
    const token = await readFile(join(config, "token"), "utf8");
    return { origin, token, id, bridge, call };
  }
  async function post(origin, path, value = {}, cookie) {
    const response = await fetch(origin + path, { method: "POST", headers: { origin, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(value), signal: limit });
    assert(response.ok, `disposable bridge ${path} returned ${response.status}`);
    return response;
  }
  try {
    const b = await pair("B", ["--enrolled-read-issuer"], coreConfig);
    const a = await pair("A", ["--enrolled-read-upstream", b.origin], coreConfig);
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
    const snap = async name => {
      const { data } = await cdp("Page.captureScreenshot", { format: "png" });
      await writeFile(join(captures, name), Buffer.from(data, "base64"));
    };
    await mkdir(captures, { recursive: true });
    await scenario({ a, b, cookie, code, cdp, evalPage, snap, post, limit });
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
    await removeBrowserScratch(root);
  }
}

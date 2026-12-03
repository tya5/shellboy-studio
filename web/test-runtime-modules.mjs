import { strict as assert } from "node:assert";
import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { build } from "vite";
import { checkRuntimeModules } from "./check-runtime-modules.mjs";

test("production admits a runtime module but refuses dev-only JavaScript and CSS modules", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "studio-runtime-modules-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = {
    "index.html": '<script type="module" src="/main.js"></script>',
    "package-lock.json": JSON.stringify({ packages: {
      "node_modules/runtime-fixture": {}, "node_modules/dev-fixture": { dev: true },
    } }),
    "node_modules/runtime-fixture/package.json": '{"name":"runtime-fixture","main":"index.js"}',
    "node_modules/runtime-fixture/index.js": 'globalThis.fixture = "shipped-runtime";',
    "node_modules/dev-fixture/package.json": '{"name":"dev-fixture","main":"index.js"}',
    "node_modules/dev-fixture/style.css": ".dev-fixture { color: red; }",
    "node_modules/dev-fixture/index.js": 'globalThis.fixture = "shipped-dev";',
  };
  for (const [file, text] of Object.entries(files)) {
    const path = join(root, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
  async function bundle(name, plugins = [checkRuntimeModules(root)]) {
    await writeFile(join(root, "main.js"), `import "${name}";`);
    return build({ configFile: false, root, logLevel: "silent", plugins,
      build: { write: false } });
  }
  const { output } = await bundle("runtime-fixture");
  assert(output.some(file => file.type === "chunk" && file.code.includes("shipped-runtime")));
  assert(!output.some(file => file.type === "chunk" && file.code.includes("shipped-dev")));
  const refusal = /Dev-only npm package loaded by production build: dev-fixture/;
  await assert.rejects(() => bundle("dev-fixture"), refusal);
  const unchecked = await bundle("dev-fixture/style.css", []);
  assert(unchecked.output.some(file => file.type === "asset" && file.fileName.endsWith(".css")
    && String(file.source).includes(".dev-fixture")));
  await assert.rejects(() => bundle("dev-fixture/style.css"), refusal);
});

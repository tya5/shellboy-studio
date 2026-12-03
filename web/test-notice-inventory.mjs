import { strict as assert } from "node:assert";
import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { build } from "vite";
import { noticeInventory } from "./notice-inventory.mjs";

test("production CSS and emitted assets count, build inputs alone do not", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "studio-notice-build-")));
  try {
    const files = {
      "index.html": '<script type="module" src="/main.js"></script>',
      "main.js": 'import "./app.css";',
      "app.css": '@import "style-only/style.css";',
      "node_modules/style-only/package.json": '{"name":"style-only"}',
      "node_modules/style-only/style.css": '@font-face { font-family: fixture; src: url("font-only/fixture.woff2"); }',
      "node_modules/font-only/package.json": '{"name":"font-only"}',
      "node_modules/font-only/fixture.woff2": "emitted fixture font bytes",
      "node_modules/build-only/input.txt": "read by build plugin, not shipped",
    };
    for (const [file, text] of Object.entries(files)) {
      await mkdir(join(root, file, ".."), { recursive: true });
      await writeFile(join(root, file), text);
    }
    const { plugin, packages } = noticeInventory(root);
    const [{ output }] = [await build({ configFile: false, root, logLevel: "silent", plugins: [plugin, {
      name: "build-only-fixture",
      buildStart() { this.addWatchFile(join(root, "node_modules/build-only/input.txt")); },
    }], build: { write: false, assetsInlineLimit: 0 } })].flat();
    assert(output.some(file => file.fileName.endsWith(".woff2")));
    assert(output.some(file => file.fileName.endsWith(".css")));
    assert.deepEqual([...packages].sort(), ["node_modules/font-only", "node_modules/style-only"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

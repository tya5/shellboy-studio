import { writeFileSync } from "node:fs";
import { relative, sep } from "node:path";
import { build } from "vite";

const [inventory] = process.argv.slice(2);
if (!inventory) throw new Error("Usage: node notice-build.mjs INVENTORY.json");
const packages = new Set();
await build({ plugins: [{
  name: "studio-bundled-notice-inventory",
  generateBundle(_, bundle) {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== "chunk") continue;
      for (const [id, module] of Object.entries(chunk.modules)) {
        if (!module.renderedLength) continue;
        const parts = relative(process.cwd(), id).split(sep);
        const index = parts.lastIndexOf("node_modules");
        if (index === -1) continue;
        if (parts[0] !== "node_modules" || !parts[index + 1]) {
          throw new Error(`Bundled package is not in the locked npm install: ${id}`);
        }
        const count = parts[index + 1].startsWith("@") ? 2 : 1;
        packages.add(parts.slice(0, index + 1 + count).join("/"));
      }
    }
  },
}] });
if (!packages.size) throw new Error("No npm modules found in the Studio bundle");
writeFileSync(inventory, JSON.stringify([...packages].sort()) + "\n");

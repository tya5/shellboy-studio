import { writeFileSync } from "node:fs";
import { build } from "vite";
import { noticeInventory } from "./notice-inventory.mjs";

const [inventory] = process.argv.slice(2);
if (!inventory) throw new Error("Usage: node notice-build.mjs INVENTORY.json");
const { plugin, packages } = noticeInventory(process.cwd());
await build({ plugins: [plugin] });
if (!packages.size) throw new Error("No npm modules found in the Studio bundle");
writeFileSync(inventory, JSON.stringify([...packages].sort()) + "\n");

import { readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";

export function checkRuntimeModules(webRoot) {
  const { packages } = JSON.parse(readFileSync(resolve(webRoot, "package-lock.json"), "utf8"));
  return {
    name: "studio-check-runtime-modules",
    enforce: "pre",
    load(id) {
      if (id.startsWith("\0")) return;
      const parts = relative(webRoot, id.split(/[?#]/, 1)[0]).split(sep);
      const index = parts.lastIndexOf("node_modules");
      if (index === -1) return;
      const name = parts.slice(index + 1, index + (parts[index + 1]?.startsWith("@") ? 3 : 2)).join("/");
      const key = [...parts.slice(0, index + 1), name].join("/");
      if (parts[0] !== "node_modules" || !Object.hasOwn(packages, key)) {
        this.error(`Loaded npm package is not in the lockfile: ${name}`);
      }
      if (packages[key].dev === true) this.error(`Dev-only npm package loaded by production build: ${name}`);
    },
  };
}

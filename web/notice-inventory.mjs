import { isAbsolute, relative, resolve, sep } from "node:path";
import { isCSSRequest } from "vite";

export function noticeInventory(webRoot) {
  const packages = new Set();
  const cssSources = new Map();
  let root;
  function record(id) {
    if (!id || id.startsWith("\0")) return;
    const path = id.split(/[?#]/, 1)[0];
    const parts = relative(webRoot, isAbsolute(path) ? path : resolve(root, path)).split(sep);
    const index = parts.lastIndexOf("node_modules");
    if (index < 0) return;
    if (parts[0] !== "node_modules" || !parts[index + 1]) {
      throw new Error(`Bundled package is not in the locked npm install: ${id}`);
    }
    const count = parts[index + 1].startsWith("@") ? 2 : 1;
    packages.add(parts.slice(0, index + 1 + count).join("/"));
  }
  return {
    packages,
    plugin: {
      name: "studio-bundled-notice-inventory",
      config(config) {
        // Vite flattens CSS imports before the bundle hooks see the stylesheet.
        const postcss = config.css?.postcss;
        if (typeof postcss === "string") throw new Error("Notice inventory requires inline PostCSS configuration");
        const inlineLimit = config.build?.assetsInlineLimit;
        if (typeof inlineLimit === "number") throw new Error("Use Vite's default or callback inline policy for release notices");
        return {
          build: {
            assetsInlineLimit(file, bytes) {
              // Vite calls this after resolving and reading the original asset,
              // before choosing a data URL or emitting a separate file.
              record(file);
              return inlineLimit?.(file, bytes);
            },
          },
          css: { postcss: { ...postcss, plugins: [...(postcss?.plugins ?? []), {
            postcssPlugin: "studio-css-notice-sources",
            OnceExit(tree, { result }) {
              const ids = new Set();
              tree.walk(node => { if (node.source?.input?.file) ids.add(node.source.input.file); });
              cssSources.set(result.opts.from, ids);
              // Explicit inline requests bypass the Vite asset limit hook.
              tree.walkDecls(declaration => {
                if (/[?&]inline(?:[&#"'\s)]|$)/.test(declaration.value)) {
                  throw declaration.error("Use size-based CSS asset inlining so the release can verify provenance");
                }
              });
            },
          }] } },
        };
      },
      configResolved(config) { root = config.root; },
      renderChunk(_, chunk) {
        // Pure CSS chunks can be deleted by Vite before generateBundle.
        for (const id of Object.keys(chunk.modules)) {
          if (!isCSSRequest(id) || /[?&](raw|inline)(?:[=&]|$)/.test(id)) continue;
          record(id);
          for (const source of cssSources.get(id) ?? []) record(source);
        }
      },
      generateBundle(_, bundle) {
        for (const output of Object.values(bundle)) {
          if (output.type === "asset") {
            for (const source of output.originalFileNames) record(source);
          } else {
            for (const [id, module] of Object.entries(output.modules)) {
              if (module.renderedLength) record(id);
            }
          }
        }
      },
    },
  };
}

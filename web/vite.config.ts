import { defineConfig } from "vite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Emit only the approved brand SVG/PNG/ICO files, not generator scripts or private files.
const brandFiles = ["studio-favicon.svg", "studio-teal.ico", "studio-teal-master.svg", "studio-teal-16.svg", "studio-teal-32.svg", "studio-teal-maskable-192.png", "studio-teal-maskable-512.png", ...[16, 32, 48, 180, 192, 512].map(size => `studio-teal-${size}.png`)];
const publicRoot = fileURLToPath(new URL("./app/public/", import.meta.url));

// Node is needed at build time only. The output in web/dist is embedded into the bridge.
export default defineConfig({
  root: "app",
  // Permit dev-only fixture imports from this package while keeping production build output rooted at app.
  server: { fs: { allow: [fileURLToPath(new URL("..", import.meta.url))] } },
  publicDir: false,
  plugins: [{
    name: "approved-studio-brand",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split("?")[0];
        const name = path?.startsWith("/assets/brand/") ? path.slice("/assets/brand/".length) : undefined;
        const file = name && brandFiles.includes(name) ? `brand/${name}` : path === "/assets/manifest.webmanifest" ? "manifest.webmanifest" : undefined;
        if (!file) return next();
        res.setHeader("Content-Type", file.endsWith(".png") ? "image/png" : file.endsWith(".svg") ? "image/svg+xml" : file.endsWith(".ico") ? "image/x-icon" : "application/manifest+json");
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.end(readFileSync(`${publicRoot}${file}`));
      });
    },
    generateBundle() {
      for (const name of brandFiles) this.emitFile({ type: "asset", fileName: `assets/brand/${name}`, source: readFileSync(`${publicRoot}brand/${name}`) });
      this.emitFile({ type: "asset", fileName: "assets/manifest.webmanifest", source: readFileSync(`${publicRoot}manifest.webmanifest`) });
    },
  }],
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  build: {
    rolldownOptions: { input: [fileURLToPath(new URL("./app/index.html", import.meta.url)), fileURLToPath(new URL("./app/team-entry.html", import.meta.url))] },
    outDir: "../dist",
    emptyOutDir: true,
    assetsDir: "assets",
    modulePreload: { polyfill: false },
    target: "es2022",
    sourcemap: false,
  },
  server: {
    host: "127.0.0.1", // Frontend only. Never proxy to an installed Studio.
  },
});

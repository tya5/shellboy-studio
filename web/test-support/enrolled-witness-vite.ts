// Use only for the disposable-browser witness. Never package this build.
import { defineConfig, mergeConfig } from "vite";
import studio from "../vite.config";

export default defineConfig(mergeConfig(studio, {
  plugins: [{
    name: "enrolled-witness-acceptance",
    enforce: "pre" as const,
    transform(source: string, id: string) {
      if (!id.endsWith("/web/app/main.ts")) return;
      const point = "  const context: DesignContext = {";
      if (!source.includes(point)) throw Error("Studio witness composition point missing");
      return source.replace(point, `  effect(() => {
    const view = model.binding.value?.longReader.value?.acceptedView.current;
    const named = view?.rows.find(row => row.excerpt === 'Owner A saved message');
    if (named?.node_id) window.dispatchEvent(new CustomEvent('fixture-local-accepted', { detail: named.node_id }));
  });\n${point}`);
    },
  }],
}));

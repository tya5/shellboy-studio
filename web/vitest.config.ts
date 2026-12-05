import { defineConfig } from "vitest/config";
import { WEB_TEST_HANG_WATCHDOG_MS } from "./test/hang-watchdog.ts";

export default defineConfig({
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  test: {
    environment: "node",
    setupFiles: ["./test/wait-lifetime.ts"],
    testTimeout: WEB_TEST_HANG_WATCHDOG_MS,
    include: ["test/**/*.test.ts", "data/test/**/*.test.ts", "ui-core/test/**/*.test.ts", "ui-core/test/gateway-escrow.test.mjs", "designs/**/*.test.{ts,tsx}", "app/**/*.test.ts"],
  },
});

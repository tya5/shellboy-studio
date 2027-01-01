import { defineConfig } from "vitest/config";
import { releaseVersions } from "./release-versions.ts";
import { WEB_TEST_HANG_WATCHDOG_MS } from "./test/hang-watchdog.ts";

export default defineConfig({
  define: releaseVersions,
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  test: {
    environment: "node",
    setupFiles: ["./test/browser-locale.ts", "./test/forbid-real-timers.ts", "./test/request-shapes-listed.ts"],
    testTimeout: WEB_TEST_HANG_WATCHDOG_MS,
    include: ["test/**/*.test.ts", "data/test/**/*.test.ts", "ui-core/test/**/*.test.ts", "ui-core/test/gateway-escrow.test.mjs", "designs/**/*.test.{ts,tsx}", "app/**/*.test.ts"],
  },
});

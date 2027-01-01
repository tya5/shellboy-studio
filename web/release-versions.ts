import { readFileSync } from "node:fs";

/** The release this Studio is built as, and the Core release it is built with: Cargo.lock names both (Studio #761). */
const lock = readFileSync(new URL("../Cargo.lock", import.meta.url), "utf8");
function locked(name: string): string {
  const version = new RegExp(`^name = "${name}"\\nversion = "([^"]+)"`, "m").exec(lock.replaceAll("\r\n", "\n"))?.[1];
  if (!version) throw new Error(`Cargo.lock has no package ${name}`);
  return JSON.stringify(version);
}
/** `define` of every configuration that builds the screens. */
export const releaseVersions = { __STUDIO_VERSION__: locked("shellboy-studio"), __CORE_VERSION__: locked("shellboy") };

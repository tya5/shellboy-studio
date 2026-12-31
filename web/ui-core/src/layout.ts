/** Layouts describe composition only. Neither scope nor capabilities come from JSON. */
export const LAYOUT_REGIONS = ["leftSidebar", "rightSidebar", "main", "header", "footer"] as const;
export const REQUIRED_SIDEBAR_PARTS = ["thread-tools", "thread-list"] as const;
export const OPTIONAL_SIDEBAR_PARTS = ["owner-picker", "awaiting", "remote-thread-list"] as const;
export type RequiredSidebarPart = typeof REQUIRED_SIDEBAR_PARTS[number];
export type OptionalSidebarPart = typeof OPTIONAL_SIDEBAR_PARTS[number];
export const LAYOUT_PARTS = [...REQUIRED_SIDEBAR_PARTS, ...OPTIONAL_SIDEBAR_PARTS, "route-content", "route-header", "connection-status", "decisions", "activity", "outputs", "thread", "app"] as const;
const containers = ["tabs", "horizontal", "vertical"] as const;
export type LayoutRegion = typeof LAYOUT_REGIONS[number];
export type LayoutPart = typeof LAYOUT_PARTS[number];
export type LayoutApp = { readonly part: "app"; readonly name: string; readonly threadId: string; readonly params: Readonly<Record<string, string>>; readonly height: "compact" | "regular" };
export type LayoutNode = LayoutApp | { readonly part: Exclude<LayoutPart, "app"> } | { readonly container: typeof containers[number]; readonly children: readonly LayoutNode[] };
export type StudioLayout = { readonly version: 1; readonly regions: Readonly<Record<LayoutRegion, readonly LayoutNode[]>> };
/** What one entry of a layout file got wrong. The words for it follow VS Code's JSON diagnostics. */
export type LayoutProblem =
  | { readonly kind: "missingProperty" | "extraProperty"; readonly property: string }
  | { readonly kind: "type"; readonly type: "object" | "array" | "string" }
  | { readonly kind: "value"; readonly values: readonly string[] }
  | { readonly kind: "pattern"; readonly pattern: string }
  | { readonly kind: "tooFewItems" | "tooManyItems" | "tooManyNodes" | "tooDeep"; readonly limit: number }
  | { readonly kind: "missingPart" | "duplicatePart" | "firstPart"; readonly part: string }
  | { readonly kind: "container"; readonly container: string };
/** A refused entry: `at` is its path in the file ("" for the whole document). */
export type LayoutEntryRejection = { readonly reason: "entry"; readonly at: string; readonly problem: LayoutProblem };
export type LayoutRejection = { readonly reason: "size" | "json" | "version" | "read" | "changed" } | LayoutEntryRejection;
export type ConsolePart = Exclude<LayoutPart, "app" | "owner-picker">;
export type ConsoleNode<P extends ConsolePart = ConsolePart> = P | LayoutApp | {
  readonly container: typeof containers[number]; readonly children: readonly ConsoleNode<P>[];
};
/** The admitted arrangement, not a document to validate in the renderer. */
export type ConsoleLayout = Readonly<{
  design: "console";
  leftSidebar: readonly ConsoleNode<RequiredSidebarPart | Exclude<OptionalSidebarPart, "owner-picker">>[];
  rightSidebar: readonly ConsoleNode<"decisions" | "activity" | "outputs" | "thread">[];
  main: readonly ConsoleNode<"route-content">[];
  header: readonly "route-header"[];
  footer: readonly ("connection-status" | LayoutApp)[];
}>;
export type LayoutAdmission = {ok: true; layout: ConsoleLayout} | {ok: false; rejection: LayoutRejection};
type Result = { ok: true; value: StudioLayout } | { ok: false; rejection: LayoutRejection };
export const MAX_LAYOUT_BYTES = 32 * 1024;
const MAX_NODES = 64;
const MAX_CONTAINER_DEPTH = 2;
const THREAD_ID = /^[A-Za-z0-9_-]{1,128}$/;

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function refusedEntry(at: string, problem: LayoutProblem): LayoutEntryRejection {
  return { reason: "entry", at, problem };
}

/** A key copied out of the file is cut, so the notice stays bounded, then quoted and escaped, so it reads as one key. */
const quoted = (key: string) => JSON.stringify(key.length > 64 ? `${key.slice(0, 64)}…` : key);

/** The first expected key that is missing, then the first key that does not belong. */
function wrongKeys(value: Record<string, unknown>, keys: readonly string[], at: string): LayoutEntryRejection | undefined {
  const missing = keys.find(key => !Object.hasOwn(value, key));
  if (missing !== undefined) return refusedEntry(at, { kind: "missingProperty", property: missing });
  const extra = Object.keys(value).find(key => !keys.includes(key));
  if (extra !== undefined) return refusedEntry(at, { kind: "extraProperty", property: quoted(extra) });
}

function wrongApp(node: Record<string, unknown>, at: string): LayoutEntryRejection | undefined {
  const keys = wrongKeys(node, ["part", "name", "threadId", "params", "height"], at);
  if (keys) return keys;
  if (typeof node.name !== "string") return refusedEntry(`${at}.name`, { kind: "type", type: "string" });
  if (typeof node.threadId !== "string") return refusedEntry(`${at}.threadId`, { kind: "type", type: "string" });
  if (!THREAD_ID.test(node.threadId)) return refusedEntry(`${at}.threadId`, { kind: "pattern", pattern: THREAD_ID.source });
  if (!object(node.params)) return refusedEntry(`${at}.params`, { kind: "type", type: "object" });
  const value = Object.entries(node.params).find(([, value]) => typeof value !== "string");
  if (value) return refusedEntry(`${at}.params[${quoted(value[0])}]`, { kind: "type", type: "string" });
  if (node.height !== "compact" && node.height !== "regular") return refusedEntry(`${at}.height`, { kind: "value", values: ["compact", "regular"] });
}

export function validateLayout(value: unknown): Result {
  const refuse = (rejection: LayoutRejection): Result => ({ ok: false, rejection });
  if (!object(value)) return refuse(refusedEntry("", { kind: "type", type: "object" }));
  const top = wrongKeys(value, ["version", "regions"], "");
  if (top) return refuse(top);
  if (value.version !== 1) return refuse({ reason: "version" });
  const regions = value.regions;
  if (!object(regions)) return refuse(refusedEntry("regions", { kind: "type", type: "object" }));
  const names = wrongKeys(regions, LAYOUT_REGIONS, "regions");
  if (names) return refuse(names);
  let remaining = MAX_NODES;
  function validateNodes(nodes: unknown, nesting: number, at: string): LayoutEntryRejection | undefined {
    if (!Array.isArray(nodes)) return refusedEntry(at, { kind: "type", type: "array" });
    for (const [index, node] of (nodes as unknown[]).entries()) {
      const here = `${at}[${index}]`;
      if (--remaining < 0) return refusedEntry(here, { kind: "tooManyNodes", limit: MAX_NODES });
      if (!object(node)) return refusedEntry(here, { kind: "type", type: "object" });
      // `part` decides what an entry is; a container's keys on a part are extras of it.
      if (!Object.hasOwn(node, "part") && (Object.hasOwn(node, "container") || Object.hasOwn(node, "children"))) {
        const keys = wrongKeys(node, ["container", "children"], here);
        if (keys) return keys;
        if (!containers.some(kind => kind === node.container)) return refusedEntry(`${here}.container`, { kind: "value", values: containers });
        if (nesting >= MAX_CONTAINER_DEPTH) return refusedEntry(here, { kind: "tooDeep", limit: MAX_CONTAINER_DEPTH });
        if (Array.isArray(node.children) && node.children.length === 0) return refusedEntry(`${here}.children`, { kind: "tooFewItems", limit: 1 });
        const inner = validateNodes(node.children, nesting + 1, `${here}.children`);
        if (inner) return inner;
        continue;
      }
      if (!Object.hasOwn(node, "part")) return refusedEntry(here, { kind: "missingProperty", property: "part" });
      if (!LAYOUT_PARTS.some(part => part === node.part)) return refusedEntry(`${here}.part`, { kind: "value", values: LAYOUT_PARTS.filter(part => part !== "owner-picker") });
      const wrong = node.part === "app" ? wrongApp(node, here) : wrongKeys(node, ["part"], here);
      if (wrong) return wrong;
    }
  }
  for (const region of LAYOUT_REGIONS) {
    const rejection = validateNodes(regions[region], 0, `regions.${region}`);
    if (rejection) return refuse(rejection);
  }
  return { ok: true, value: value as StudioLayout };
}

export function parseLayout(source: string): Result {
  if (source.length > MAX_LAYOUT_BYTES || new TextEncoder().encode(source).length > MAX_LAYOUT_BYTES) return { ok: false, rejection: { reason: "size" } };
  let value: unknown;
  try { value = JSON.parse(source); } catch { return { ok: false, rejection: { reason: "json" } }; }
  return validateLayout(value);
}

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
export type LayoutNode = LayoutApp | { readonly part: LayoutPart } | { readonly container: typeof containers[number]; readonly children: readonly LayoutNode[] };
export type StudioLayout = { readonly version: 1; readonly regions: Readonly<Record<LayoutRegion, readonly LayoutNode[]>> };
export type LayoutRejection = "size" | "json" | "version" | "format" | "bounds" | "unsupported" | "read" | "changed";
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
export type LayoutAdmission = {ok: true; layout: ConsoleLayout} | {ok: false; reason: LayoutRejection};
type Result<T, E> = { ok: true; value: T } | { ok: false; reason: E };
export const MAX_LAYOUT_BYTES = 32 * 1024;
const MAX_NODES = 64;
const MAX_CONTAINER_DEPTH = 2;

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function matches(value: Record<string, unknown>, keys: readonly string[]) {
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

export function validateLayout(value: unknown): Result<StudioLayout, "version" | "format" | "bounds"> {
  if (!object(value) || !matches(value, ["version", "regions"])) return { ok: false, reason: "format" };
  if (value.version !== 1) return { ok: false, reason: "version" };
  const regions = value.regions;
  if (!object(regions) || !matches(regions, LAYOUT_REGIONS)) return { ok: false, reason: "format" };
  let remaining = MAX_NODES;
  function validateNodes(nodes: unknown, nesting: number): "format" | "bounds" | undefined {
    if (!Array.isArray(nodes)) return "format";
    for (const node of nodes as unknown[]) {
      if (--remaining < 0) return "bounds";
      if (!object(node)) return "format";
      if (node.part === "app" && matches(node, ["part", "name", "threadId", "params", "height"])) {
        if (!validApp(node)) return "format";
        continue;
      }
      if (matches(node, ["part"]) && LAYOUT_PARTS.some(part => part === node.part)) continue;
      if (!matches(node, ["container", "children"]) || !containers.some(kind => kind === node.container)) return "format";
      if (nesting >= MAX_CONTAINER_DEPTH) return "bounds";
      if (!Array.isArray(node.children) || node.children.length === 0) return "format";
      const reason = validateNodes(node.children, nesting + 1);
      if (reason) return reason;
    }
  }
  for (const region of LAYOUT_REGIONS) {
    const reason = validateNodes(regions[region], 0);
    if (reason) return { ok: false, reason };
  }
  return { ok: true, value: value as StudioLayout };
}

export function parseLayout(source: string | null): Result<StudioLayout, Exclude<LayoutRejection, "unsupported" | "read" | "changed">> {
  if (source === null) return { ok: false, reason: "format" };
  if (source.length > MAX_LAYOUT_BYTES || new TextEncoder().encode(source).length > MAX_LAYOUT_BYTES) return { ok: false, reason: "size" };
  let value: unknown;
  try { value = JSON.parse(source); } catch { return { ok: false, reason: "json" }; }
  return validateLayout(value);
}

function validApp(node: Record<string, unknown>): boolean {
  if (typeof node.name !== "string") return false;
  if (typeof node.threadId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(node.threadId)) return false;
  if (node.height !== "compact" && node.height !== "regular") return false;
  if (!object(node.params)) return false;
  return Object.values(node.params).every(value => typeof value === "string");
}

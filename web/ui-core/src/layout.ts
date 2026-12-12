/** Layouts describe composition only. Neither scope nor capabilities come from JSON. */
export const LAYOUT_REGIONS = ["leftSidebar", "rightSidebar", "main", "header", "footer"] as const;
export const LAYOUT_PARTS = ["thread-tools", "thread-list", "route-content", "route-header", "connection-status", "decisions", "activity", "thread", "app"] as const;
const containers = ["tabs", "horizontal", "vertical"] as const;
export type LayoutRegion = typeof LAYOUT_REGIONS[number];
export type LayoutPart = typeof LAYOUT_PARTS[number];
export type LayoutNode = { readonly part: LayoutPart } | { readonly container: typeof containers[number]; readonly children: readonly LayoutNode[] };
export type StudioLayout = { readonly version: 1; readonly regions: Readonly<Record<LayoutRegion, readonly LayoutNode[]>> };
export type LayoutRejection = "size" | "json" | "version" | "format" | "bounds" | "unsupported";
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

export function parseLayout(source: string | null): Result<StudioLayout, Exclude<LayoutRejection, "unsupported">> {
  if (source === null) return { ok: false, reason: "format" };
  if (source.length > MAX_LAYOUT_BYTES || new TextEncoder().encode(source).length > MAX_LAYOUT_BYTES) return { ok: false, reason: "size" };
  let value: unknown;
  try { value = JSON.parse(source); } catch { return { ok: false, reason: "json" }; }
  return validateLayout(value);
}

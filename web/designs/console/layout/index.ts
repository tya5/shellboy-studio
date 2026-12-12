import { REQUIRED_SIDEBAR_PARTS, OPTIONAL_SIDEBAR_PARTS, parseLayout, validateLayout, type LayoutApp, type LayoutNode, type LayoutPart, type LayoutAdmission, type ConsoleLayout, type StudioLayout } from "../../../ui-core/src/layout";
import bundled from "./default.json";

const inspector = ["decisions", "activity", "thread"] as const;
export type InspectorTabPart = typeof inspector[number];

/** A region with exclusive parts requires one renderer admission per part, in input order. */
function admit<T extends LayoutPart>(nodes: readonly LayoutNode[], supported: readonly T[]): readonly T[] | undefined {
  if (nodes.length !== supported.length) return;
  const parts: T[] = [];
  for (const node of nodes) {
    const part = "part" in node && supported.find(part => part === node.part);
    if (!part || parts.includes(part)) return;
    parts.push(part);
  }
  return Object.freeze(parts);
}

function admitApps<T extends LayoutPart>(nodes: readonly LayoutNode[], required: readonly T[]): readonly (T | LayoutApp)[] | undefined {
  const fixed = admit(nodes.slice(0, required.length), required);
  const apps = nodes.slice(required.length);
  if (!fixed || !apps.every((node): node is LayoutApp => "name" in node)) return;
  return Object.freeze([...fixed, ...apps.map(node => Object.freeze({ ...node, params: Object.freeze({...node.params}) }))]);
}

function admitSidebar(nodes: readonly LayoutNode[]): ConsoleLayout["leftSidebar"] | undefined {
  const firstApp = nodes.findIndex(node => "name" in node);
  const fixed = nodes.slice(0, firstApp < 0 ? nodes.length : firstApp);
  const supported = [...REQUIRED_SIDEBAR_PARTS, ...OPTIONAL_SIDEBAR_PARTS.filter(part =>
    fixed.some(node => "part" in node && node.part === part))];
  const sidebar = admitApps(nodes, supported);
  if (!sidebar) return;
  // Older files placed the local list explicitly and had no remote list leaf.
  const hasRemote = sidebar.includes("remote-thread-list");
  const admitted: ConsoleLayout["leftSidebar"][number][] = sidebar.includes("awaiting") ? [] : ["awaiting"];
  for (const part of sidebar) {
    if (part === "owner-picker") continue; // Row selection replaces the retired picker.
    admitted.push(part);
    if (part === "thread-list" && !hasRemote) admitted.push("remote-thread-list");
  }
  return Object.freeze(admitted);
}

function bind({ regions }: StudioLayout): ConsoleLayout | undefined {
  const tabs = regions.rightSidebar[0];
  if (regions.rightSidebar.length !== 1 || !tabs || !("container" in tabs) || tabs.container !== "tabs") return;
  const leftSidebar = admitSidebar(regions.leftSidebar);
  const rightSidebar = admit(tabs.children, inspector);
  const main = admit(regions.main, ["route-content"]);
  const header = admit(regions.header, ["route-header"]);
  const footer = admitApps(regions.footer, ["connection-status"]);
  if (leftSidebar && rightSidebar && main && header && footer) return Object.freeze({ design: "console", leftSidebar, rightSidebar, main, header, footer });
}

const checkedDefault = validateLayout(bundled);
const boundDefault = checkedDefault.ok ? bind(checkedDefault.value) : undefined;
if (!boundDefault) throw new Error("Invalid bundled Console layout");
export const defaultConsoleLayout = boundDefault;

export function admitConsoleLayout(source: string): LayoutAdmission {
  const result = parseLayout(source);
  if (!result.ok) return result;
  const layout = bind(result.value);
  return layout ? { ok: true, layout } : { ok: false, reason: "unsupported" };
}

import { parseLayout, validateLayout, type LayoutNode, type LayoutPart, type LayoutRejection, type StudioLayout } from "../../../ui-core/src/layout";
import bundled from "./default.json";

const sidebar = ["thread-tools", "thread-list"] as const;
const inspector = ["decisions", "activity", "thread"] as const;
export type SidebarPart = typeof sidebar[number];
export type InspectorTabPart = typeof inspector[number];

type ConsoleLayout = Readonly<{
  leftSidebar: readonly SidebarPart[];
  rightSidebar: readonly InspectorTabPart[];
  main: readonly "route-content"[];
  header: readonly "route-header"[];
  footer: readonly "connection-status"[];
}>;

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

function bind({ regions }: StudioLayout): ConsoleLayout | undefined {
  const tabs = regions.rightSidebar[0];
  if (regions.rightSidebar.length !== 1 || !tabs || !("container" in tabs) || tabs.container !== "tabs") return;
  const leftSidebar = admit(regions.leftSidebar, sidebar);
  const rightSidebar = admit(tabs.children, inspector);
  const main = admit(regions.main, ["route-content"]);
  const header = admit(regions.header, ["route-header"]);
  const footer = admit(regions.footer, ["connection-status"]);
  if (leftSidebar && rightSidebar && main && header && footer) return Object.freeze({ leftSidebar, rightSidebar, main, header, footer });
}

const checkedDefault = validateLayout(bundled);
const boundDefault = checkedDefault.ok ? bind(checkedDefault.value) : undefined;
if (!boundDefault) throw new Error("Invalid bundled Console layout");
export const defaultConsoleLayout = boundDefault;

export function resolveConsoleLayout(source: string | null | undefined): { layout: ConsoleLayout; rejection?: LayoutRejection } {
  if (source === undefined) return { layout: defaultConsoleLayout };
  const result = parseLayout(source);
  if (!result.ok) return { layout: defaultConsoleLayout, rejection: result.reason };
  const layout = bind(result.value);
  return layout ? { layout } : { layout: defaultConsoleLayout, rejection: "unsupported" };
}

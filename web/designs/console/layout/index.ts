import { REQUIRED_SIDEBAR_PARTS, OPTIONAL_SIDEBAR_PARTS, parseLayout, validateLayout, refusedEntry, type LayoutEntryRejection, type LayoutApp, type LayoutNode, type LayoutPart, type ConsoleNode, type ConsolePart, type LayoutAdmission, type ConsoleLayout, type StudioLayout } from "../../../ui-core/src/layout";
import bundled from "./default.json";

const inspector = ["decisions", "activity", "outputs", "thread"] as const;
export type InspectorTabPart = typeof inspector[number];

const freezeApp = (app: LayoutApp): LayoutApp => Object.freeze({ ...app, params: Object.freeze({ ...app.params }) });

/** The header and the footer take no containers: the fixed parts in order, then Apps where the region has them. */
function admitFlat<T extends LayoutPart>(nodes: readonly LayoutNode[], required: readonly T[], apps: boolean, at: string): readonly (T | LayoutApp)[] | LayoutEntryRejection {
  if (!apps && nodes.length > required.length) {
    // Name the extra entry: the first one that is not the permitted part standing where it may stay.
    const kept = nodes.findIndex(node => "part" in node && node.part === required[0]);
    return refusedEntry(`${at}[${kept > 0 ? 0 : required.length}]`, { kind: "tooManyItems", limit: required.length });
  }
  const result: (T | LayoutApp)[] = [];
  for (const [index, node] of nodes.entries()) {
    const here = `${at}[${index}]`;
    if ("container" in node) return refusedEntry(here, { kind: "container", container: node.container });
    const fixed = required[index];
    if (fixed) {
      // A fixed part that stands later in the region has to move; naming it as a value would ask for a second one.
      if (node.part !== fixed) return nodes.some(other => "part" in other && other.part === fixed)
        ? refusedEntry(here, { kind: "firstPart", part: fixed }) : refusedEntry(`${here}.part`, { kind: "value", values: [fixed] });
      result.push(fixed);
    } else if (apps && "name" in node) result.push(freezeApp(node));
    else if (required.some(part => part === node.part)) return refusedEntry(here, { kind: "duplicatePart", part: node.part });
    else return refusedEntry(`${here}.part`, { kind: "value", values: ["app"] });
  }
  const missing = required[nodes.length];
  return missing ? refusedEntry(at, { kind: "missingPart", part: missing }) : Object.freeze(result);
}

function admitTree<P extends ConsolePart>(nodes: readonly LayoutNode[], allowed: readonly P[], required: readonly P[], at: string, sidebar = false): readonly ConsoleNode<P>[] | LayoutEntryRejection {
  const seen = new Set<P>();
  let ownerPicker = false;
  const placed = (input: readonly LayoutNode[], part: P): boolean => input.some(node => "container" in node ? placed(node.children, part) : node.part === part);
  function visit(input: readonly LayoutNode[], path: string, insideTabs = false): readonly ConsoleNode<P>[] | LayoutEntryRejection {
    const result: ConsoleNode<P>[] = [];
    for (const [index, node] of input.entries()) {
      const here = `${path}[${index}]`;
      if ("container" in node) {
        const tabs = node.container === "tabs";
        if (tabs && insideTabs) return refusedEntry(`${here}.container`, { kind: "container", container: node.container });
        const children = visit(node.children, `${here}.children`, insideTabs || tabs);
        if ("reason" in children) return children;
        if (children.length) result.push(Object.freeze({ container: node.container, children }));
      } else if ("name" in node) result.push(freezeApp(node));
      else if (sidebar && node.part === "owner-picker") {
        if (ownerPicker) return refusedEntry(here, { kind: "duplicatePart", part: node.part });
        ownerPicker = true;
      } else {
        const part = allowed.find(part => part === node.part);
        // Offer only what the region does not have yet.
        if (!part) return refusedEntry(`${here}.part`, { kind: "value", values: [...allowed.filter(part => !placed(nodes, part)), "app"] });
        if (seen.has(part)) return refusedEntry(here, { kind: "duplicatePart", part });
        seen.add(part);
        result.push(part);
      }
    }
    return Object.freeze(result);
  }
  const tree = visit(nodes, at);
  if ("reason" in tree) return tree;
  const missing = required.find(part => !seen.has(part));
  return missing ? refusedEntry(at, { kind: "missingPart", part: missing }) : tree;
}

function admitSidebar(nodes: readonly LayoutNode[]): ConsoleLayout["leftSidebar"] | LayoutEntryRejection {
  const sidebar = admitTree(nodes, [...REQUIRED_SIDEBAR_PARTS, ...OPTIONAL_SIDEBAR_PARTS.filter(part => part !== "owner-picker")], REQUIRED_SIDEBAR_PARTS, "regions.leftSidebar", true);
  if ("reason" in sidebar) return sidebar;
  type Node = ConsoleLayout["leftSidebar"][number];
  const contains = (tree: readonly Node[], part: string): boolean => tree.some(node => node === part || typeof node !== "string" && "container" in node && contains(node.children, part));
  const addRemote = (tree: readonly Node[]): readonly Node[] => Object.freeze(tree.flatMap((node): Node[] => {
    if (node === "thread-list") return [node, "remote-thread-list"];
    return [typeof node !== "string" && "container" in node ? Object.freeze({ ...node, children: addRemote(node.children) }) : node];
  }));
  // An omitted Awaiting section stands right after the Thread tools, so its arrival with the first hello
  // moves nothing already drawn (Studio issue 609).
  const addAwaiting = (tree: readonly Node[]): readonly Node[] => Object.freeze(tree.flatMap((node): Node[] => {
    if (node === "thread-tools") return [node, "awaiting"];
    return [typeof node !== "string" && "container" in node ? Object.freeze({ ...node, children: addAwaiting(node.children) }) : node];
  }));
  const placed = contains(sidebar, "remote-thread-list") ? sidebar : addRemote(sidebar);
  return contains(sidebar, "awaiting") ? placed : addAwaiting(placed);
}

function bind({ regions }: StudioLayout): LayoutAdmission {
  const refused = (rejection: LayoutEntryRejection): LayoutAdmission => ({ ok: false, rejection });
  const leftSidebar = admitSidebar(regions.leftSidebar);
  if ("reason" in leftSidebar) return refused(leftSidebar);
  const rightSidebar = admitTree(regions.rightSidebar, inspector, inspector, "regions.rightSidebar");
  if ("reason" in rightSidebar) return refused(rightSidebar);
  const main = admitTree(regions.main, ["route-content"], ["route-content"], "regions.main");
  if ("reason" in main) return refused(main);
  const header = admitFlat(regions.header, ["route-header"], false, "regions.header");
  if ("reason" in header) return refused(header);
  const footer = admitFlat(regions.footer, ["connection-status"], true, "regions.footer");
  if ("reason" in footer) return refused(footer);
  return { ok: true, layout: Object.freeze({ design: "console", leftSidebar, rightSidebar, main, header: header as ConsoleLayout["header"], footer }) };
}

const checkedDefault = validateLayout(bundled);
const boundDefault = checkedDefault.ok ? bind(checkedDefault.value) : checkedDefault;
if (!boundDefault.ok) throw new Error("Invalid bundled Console layout");
export const defaultConsoleLayout = boundDefault.layout;

export function admitConsoleLayout(source: string): LayoutAdmission {
  const result = parseLayout(source);
  return result.ok ? bind(result.value) : result;
}

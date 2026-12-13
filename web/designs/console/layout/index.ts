import { REQUIRED_SIDEBAR_PARTS, OPTIONAL_SIDEBAR_PARTS, parseLayout, validateLayout, type LayoutApp, type LayoutNode, type LayoutPart, type ConsoleNode, type ConsolePart, type LayoutAdmission, type ConsoleLayout, type StudioLayout } from "../../../ui-core/src/layout";
import bundled from "./default.json";

const inspector = ["decisions", "activity", "outputs", "thread"] as const;
const requiredInspector = ["decisions", "activity", "thread"] as const;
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

function admitTree<P extends ConsolePart>(nodes: readonly LayoutNode[], allowed: readonly P[], required: readonly P[], sidebar = false): readonly ConsoleNode<P>[] | undefined {
  const seen = new Set<P>();
  let ownerPicker = false;
  function visit(input: readonly LayoutNode[], insideTabs = false): readonly ConsoleNode<P>[] | undefined {
    const result: ConsoleNode<P>[] = [];
    for (const node of input) {
      if ("container" in node) {
        const tabs = node.container === "tabs";
        if (tabs && insideTabs) return;
        const children = visit(node.children, insideTabs || tabs);
        if (!children) return;
        if (children.length) result.push(Object.freeze({ container: node.container, children }));
      } else if ("name" in node) result.push(Object.freeze({ ...node, params: Object.freeze({ ...node.params }) }));
      else if (sidebar && node.part === "owner-picker" && !ownerPicker) ownerPicker = true;
      else {
        const part = allowed.find(part => part === node.part);
        if (!part || seen.has(part)) return;
        seen.add(part);
        result.push(part);
      }
    }
    return Object.freeze(result);
  }
  const tree = visit(nodes);
  if (tree && required.every(part => seen.has(part))) return tree;
}

function admitSidebar(nodes: readonly LayoutNode[]): ConsoleLayout["leftSidebar"] | undefined {
  const sidebar = admitTree(nodes, [...REQUIRED_SIDEBAR_PARTS, ...OPTIONAL_SIDEBAR_PARTS.filter(part => part !== "owner-picker")], REQUIRED_SIDEBAR_PARTS, true);
  if (!sidebar) return;
  type Node = ConsoleLayout["leftSidebar"][number];
  const contains = (tree: readonly Node[], part: string): boolean => tree.some(node => node === part || typeof node !== "string" && "container" in node && contains(node.children, part));
  const addRemote = (tree: readonly Node[]): readonly Node[] => Object.freeze(tree.flatMap((node): Node[] => {
    if (node === "thread-list") return [node, "remote-thread-list"];
    return [typeof node !== "string" && "container" in node ? Object.freeze({ ...node, children: addRemote(node.children) }) : node];
  }));
  const placed = contains(sidebar, "remote-thread-list") ? sidebar : addRemote(sidebar);
  return contains(sidebar, "awaiting") ? placed : Object.freeze(["awaiting", ...placed]);
}

function bind({ regions }: StudioLayout): ConsoleLayout | undefined {
  const leftSidebar = admitSidebar(regions.leftSidebar);
  const admitted = admitTree(regions.rightSidebar, inspector, requiredInspector);
  type Node = ConsoleLayout["rightSidebar"][number];
  const containsOutputs = (nodes: readonly Node[]): boolean => nodes.some(node => node === "outputs" ||
    typeof node !== "string" && "container" in node && containsOutputs(node.children));
  const addOutputs = (nodes: readonly Node[]): readonly Node[] => Object.freeze(nodes.flatMap((node): Node[] =>
    node === "thread" ? ["outputs", node] : [typeof node !== "string" && "container" in node
      ? Object.freeze({ ...node, children: addOutputs(node.children) }) : node]));
  const rightSidebar = admitted && (containsOutputs(admitted) ? admitted : addOutputs(admitted));
  const main = admitTree(regions.main, ["route-content"], ["route-content"]);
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

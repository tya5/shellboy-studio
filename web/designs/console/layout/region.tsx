import { Fragment, type ComponentChildren } from "preact";
import { useId, useLayoutEffect, useState } from "preact/hooks";
import type { DesignContext } from "../../../ui-core/src";
import type { ConsoleNode, ConsolePart, LayoutApp } from "../../../ui-core/src/layout";
import { LayoutAppHost } from "../screens/LayoutApp";
import { PanelTabs, type PanelTabItem } from "../system/components/PanelTabs";
import { PanelPage } from "../system/components/PanelTabs/PanelPage";

type TabBranch<P extends ConsolePart> = { item: PanelTabItem; parts: readonly P[] };
type TabOwner<P extends ConsolePart> = {
  selected(branches: readonly TabBranch<P>[]): string | undefined;
  select(branch: TabBranch<P>, branches: readonly TabBranch<P>[]): void;
  placement?: "sheet" | "dock";
  collapsed?: boolean;
  onSheetActiveLabel?: (label: string | undefined) => void;
};

export function Region<P extends ConsolePart>({ nodes, render, app, describe, label, available, appAvailable = true, owner, exposed = true, runs }: {
  nodes: readonly ConsoleNode<P>[];
  render(part: P, visible: boolean): ComponentChildren;
  app(spec: LayoutApp): ComponentChildren;
  describe(part: P): PanelTabItem;
  label: string;
  available?(part: P): boolean;
  appAvailable?: boolean;
  owner?: TabOwner<P>;
  exposed?: boolean;
  /**
   * Parts that share one section per scope. A scope is the top-level region or one branch of a tabs container. In each scope each run of
   * adjacent shown `is` leaves is wrapped once; `first` marks the first run of the scope, `visible` whether the scope is exposed, and
   * `owner` whether this scope may carry the region's single identity (the top-level scope when it has a run, else the first tabs
   * container's branches, of which one is exposed at a time).
   */
  runs?: { is(part: P): boolean; wrap(children: ComponentChildren, scope: { first: boolean; visible: boolean; owner: boolean }): ComponentChildren };
}) {
  const prefix = useId();
  const eligible = (node: ConsoleNode<P>): boolean => typeof node === "string" ? available?.(node) ?? true
    : "name" in node ? appAvailable : node.children.some(eligible);
  const parts = (node: ConsoleNode<P>): P[] => typeof node === "string" ? [node]
    : "name" in node ? [] : node.children.filter(eligible).flatMap(parts);
  const description = (node: ConsoleNode<P>): string => typeof node === "string" ? describe(node).label
    : "name" in node ? node.name : node.children.filter(eligible).map(description).join(" / ");
  type Scope = { first: P | undefined; owner: boolean };
  // The first `is` part of a scope in document order; tabs branches are scopes of their own.
  const scopeFirst = (tree: readonly ConsoleNode<P>[]): P | undefined => {
    for (const node of tree) {
      if (!eligible(node)) continue;
      if (typeof node === "string") { if (runs?.is(node)) return node; }
      else if ("children" in node && node.container !== "tabs") { const found = scopeFirst(node.children); if (found !== undefined) return found; }
    }
  };
  const topFirst = runs && scopeFirst(nodes);
  // With no run in the top-level scope, the first tabs container holding an `is` part owns the identity.
  const ownerTabs = (tree: readonly ConsoleNode<P>[], path: string): string | undefined => {
    for (const [i, node] of tree.entries()) {
      if (!eligible(node) || typeof node === "string" || !("children" in node)) continue;
      if (node.container === "tabs") { if (parts(node).some(part => runs!.is(part))) return `${path}-${i}`; }
      else { const found = ownerTabs(node.children, `${path}-${i}`); if (found !== undefined) return found; }
    }
  };
  const tabsOwner = runs && topFirst === undefined ? ownerTabs(nodes, "") : undefined;
  function renderNodes(tree: readonly ConsoleNode<P>[], visible: boolean, path: string, scope: Scope): ComponentChildren {
    const shown = tree.map((node, index) => ({ node, index })).filter(entry => eligible(entry.node));
    const out: ComponentChildren[] = [];
    for (let i = 0; i < shown.length;) {
      const { node, index } = shown[i]!;
      if (runs && typeof node === "string" && runs.is(node)) {
        const run = [shown[i++]!];
        while (i < shown.length && typeof shown[i]!.node === "string" && runs.is(shown[i]!.node as P)) run.push(shown[i++]!);
        out.push(<Fragment key={`run-${index}`}>{runs.wrap(
          run.map(entry => <Fragment key={entry.node as string}>{renderNode(entry.node, visible, `${path}-${entry.index}`, scope)}</Fragment>),
          { first: run.some(entry => entry.node === scope.first), visible, owner: scope.owner })}</Fragment>);
      } else {
        out.push(<Fragment key={typeof node === "string" ? node : index}>{renderNode(node, visible, `${path}-${index}`, scope)}</Fragment>);
        i++;
      }
    }
    return out;
  }
  function renderNode(node: ConsoleNode<P>, visible: boolean, path: string, scope: Scope, alone = false): ComponentChildren {
    if (typeof node === "string") return alone && runs?.is(node) ? runs.wrap(render(node, visible), { first: node === scope.first, visible, owner: scope.owner }) : render(node, visible);
    if ("name" in node) return app(node);
    const entries = node.children.flatMap((child, i) => eligible(child) ? [{ child, path: `${path}-${i}` }] : []);
    if (node.container !== "tabs") return <div class={`layout-container layout-${node.container}`}>
      {entries.map(entry => <div class="layout-cell" key={entry.path}>{renderNode(entry.child, visible, entry.path, scope, true)}</div>)}
    </div>;
    const branches = entries.map(entry => ({
      item: typeof entry.child === "string" && owner ? describe(entry.child) : { id: owner ? `inspector${entry.path}` : `${prefix}${entry.path}`, label: description(entry.child) },
      parts: parts(entry.child),
    }));
    const renderBranch = (i: number, active: boolean) => {
      const child = entries[i]!.child;
      return renderNode(child, visible && active, entries[i]!.path, { first: runs && scopeFirst([child]), owner: path === tabsOwner }, true);
    };
    return owner ? <TabGroup label={label} branches={branches} render={renderBranch} owner={owner} exposed={visible} />
      : <LocalTabs label={label} branches={branches} render={renderBranch} exposed={visible} />;
  }
  return <>{renderNodes(nodes, exposed, "", { first: topFirst, owner: topFirst !== undefined })}</>;
}

type TabsProps<P extends ConsolePart> = { label: string; branches: readonly TabBranch<P>[]; exposed: boolean; render(index: number, visible: boolean): ComponentChildren };
function LocalTabs<P extends ConsolePart>(props: TabsProps<P>) {
  const [selected, select] = useState<string>();
  return <TabGroup {...props} owner={{ selected: () => selected, select: ({ item }) => select(item.id) }} />;
}

function TabGroup<P extends ConsolePart>({ label, branches, render, exposed, owner }: TabsProps<P> & { owner: TabOwner<P> }) {
  const selected = owner.selected(branches) ?? branches[0]?.item.id;
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set());
  useLayoutEffect(() => {
    if (exposed && selected) setVisited(prior => prior.has(selected) ? prior : new Set([...prior, selected]));
  }, [exposed, selected]);
  return <div class="layout-container layout-tabs">
    {!owner.collapsed && <PanelTabs label={label} items={branches.map(branch => branch.item)} selected={selected ?? ""}
      placement={owner.placement} onSheetActiveLabel={owner.onSheetActiveLabel}
      onSelect={id => { const branch = branches.find(candidate => candidate.item.id === id); if (branch) owner.select(branch, branches); }} />}
    <div class="panel-pages" hidden={owner.collapsed}>
      {branches.map(({ item }, i) => <PanelPage id={item.id} key={item.id} hidden={!exposed || selected !== item.id}>
        {(exposed && selected === item.id) || visited.has(item.id) ? render(i, exposed && selected === item.id) : null}
      </PanelPage>)}
    </div>
  </div>;
}

export function layoutAppsAvailable(context: DesignContext) { return !context.owners?.selected.value; }
export function layoutApp(context: DesignContext, spec: LayoutApp) {
  return layoutAppsAvailable(context) ? <LayoutAppHost key={`${spec.threadId}:${spec.name}`} context={context} spec={spec} /> : null;
}

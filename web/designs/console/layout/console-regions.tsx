import type { ComponentChildren } from "preact";
import type { DesignContext } from "../../../ui-core/src";
import type { ConsoleLayout, LayoutApp } from "../../../ui-core/src/layout";
import { ShellPriority } from "../screens/ShellPriority";
import { SidebarParts, type SidebarSlots } from "./sidebar-parts";
import { Region, layoutApp, layoutAppsAvailable } from "./region";

const isApp = (node: ConsoleLayout["leftSidebar"][number]): node is LayoutApp => typeof node !== "string" && "name" in node;

function usesSeparateSidebarSlots(layout: ConsoleLayout) {
  const first = layout.leftSidebar.findIndex(isApp);
  return first >= 0 && layout.leftSidebar.slice(0, first).every(node => typeof node === "string")
    && layout.leftSidebar.slice(first).every(isApp);
}

export function sidebarAppSlots(layout: ConsoleLayout, context: DesignContext) {
  // Existing flat App slots still respect the shell's required-space allocation.
  const apps = usesSeparateSidebarSlots(layout) ? layout.leftSidebar.filter(isApp) : [];
  return apps.length && !context.owners?.selected.value ? apps.map(spec => layoutApp(context, spec)) : null;
}

export function ConsoleRegion(props: { layout: ConsoleLayout; context: DesignContext } & (
  { name: "header"; children: ComponentChildren } |
  { name: "leftSidebar"; slots: SidebarSlots; selection: ComponentChildren; close(): void } |
  { name: "main"; children: ComponentChildren; footer: ComponentChildren }
)) {
  const { layout, context } = props;
  if (props.name === "header") return <>{props.children}</>;
  if (props.name === "leftSidebar") return <SidebarParts parts={usesSeparateSidebarSlots(layout) ? layout.leftSidebar.filter(node => !isApp(node)) : layout.leftSidebar}
    slots={props.slots} selection={props.selection} close={props.close} context={context} />;
  const t = context.model.t.value;
  const footerApps = layout.footer.filter(node => typeof node !== "string");
  const content = <Region nodes={layout.main} label={t("layout.container")} describe={() => ({ id: "route-content", label: t("layout.routeContent") })}
    appAvailable={layoutAppsAvailable(context)}
    render={() => props.children} app={spec => layoutApp(context, spec)} />;
  const hasComposition = layout.main.some(node => typeof node !== "string");
  return <ShellPriority slots={footerApps.length ? footerApps.map(spec => layoutApp(context, spec)) : null}>
    {hasComposition ? <div class="main-region">{content}</div> : content}
    {layout.footer.includes("connection-status") ? props.footer : null}
  </ShellPriority>;
}

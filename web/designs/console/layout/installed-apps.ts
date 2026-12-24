import { useEffect, useMemo, useState } from "preact/hooks";
import { Cancel } from "../../../data/src";
import { ownerInfo, type OwnerSource, type ScreenData } from "../../../ui-core/src/owner-connection";
import type { AppModel } from "../../../ui-core/src/model";
import type { ConsoleLayout, ConsoleNode, ConsolePart, LayoutApp } from "../../../ui-core/src/layout";

function leaves<P extends ConsolePart>(nodes: readonly ConsoleNode<P>[]): LayoutApp[] {
  return nodes.flatMap(node => typeof node === "string" ? [] : "name" in node ? [node] : leaves(node.children));
}

function admit<P extends ConsolePart>(nodes: readonly ConsoleNode<P>[], installed: ReadonlySet<LayoutApp>): readonly ConsoleNode<P>[] {
  return nodes.flatMap((node): ConsoleNode<P>[] => {
    if (typeof node === "string") return [node];
    if ("name" in node) return installed.has(node) ? [node] : [];
    const children = admit(node.children, installed);
    return children.length ? [{ ...node, children }] : [];
  });
}

export function useInstalledLayoutApps(layout: ConsoleLayout, data: OwnerSource & Pick<ScreenData, "operations" | "threadContext">, catalogue: AppModel["apps"], enabled: boolean): ConsoleLayout {
  const groups = useMemo(() => {
    const byThread = new Map<string, Map<string, LayoutApp[]>>();
    for (const app of [...leaves(layout.leftSidebar), ...leaves(layout.rightSidebar), ...leaves(layout.main),
      ...layout.footer.filter((part): part is LayoutApp => typeof part !== "string")]) {
      const names = byThread.get(app.threadId) ?? new Map<string, LayoutApp[]>();
      const placements = names.get(app.name) ?? [];
      placements.push(app);
      names.set(app.name, placements);
      byThread.set(app.threadId, names);
    }
    return byThread;
  }, [layout]);
  const instance = ownerInfo(data)?.instance_id ?? undefined;
  const scope = useMemo(() => ({}), [data, groups, enabled]);
  const [publication, setPublication] = useState<{ scope: object; instance: string; installed: ReadonlySet<LayoutApp> }>();
  const retained = publication?.scope === scope && (!instance || publication.instance === instance) ? publication.installed : undefined;
  useEffect(() => {
    if (!enabled || !instance || !groups.size) return;
    let live = true;
    const reads = new Map<readonly LayoutApp[], Cancel>();
    const read = (thread: string, name: string, placements: readonly LayoutApp[]) => {
      reads.get(placements)?.cancel();
      const cancel = new Cancel();
      reads.set(placements, cancel);
      void data.operations.appsAvailability(data.threadContext(thread), name, { cancel, selectedInstance: instance }).then(out => {
        if (!live || cancel.cancelled || !out.ok) return;
        const { installed } = out.value;
        setPublication(old => {
          const before = old?.scope === scope && old.instance === instance ? old.installed : undefined;
          if (placements.every(app => !!before?.has(app) === installed)) return old;
          const next = new Set(before);
          for (const app of placements) {
            if (installed) next.add(app); else next.delete(app);
          }
          return { scope, instance, installed: next };
        });
      });
    };
    const watches = [...groups].map(([thread, names]) => {
      const recheck = () => names.forEach((placements, name) => read(thread, name, placements));
      const watch = catalogue.watchCatalogue(thread, recheck);
      recheck();
      return watch;
    });
    return () => { live = false; for (const read of reads.values()) read.cancel(); for (const watch of watches) watch?.close(); };
  }, [scope, data, catalogue, groups, enabled, instance]);
  return useMemo(() => {
    if (!groups.size) return layout;
    const installed = retained ?? new Set<LayoutApp>();
    return { ...layout, leftSidebar: admit(layout.leftSidebar, installed), rightSidebar: admit(layout.rightSidebar, installed),
      main: admit(layout.main, installed), footer: layout.footer.filter(part => typeof part === "string" || installed.has(part)) };
  }, [groups, layout, retained]);
}

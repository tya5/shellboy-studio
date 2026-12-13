import { useEffect, useMemo, useState } from "preact/hooks";
import { Cancel, type ShellboyData } from "../../../data/src";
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

export function useInstalledLayoutApps(layout: ConsoleLayout, data: ShellboyData, enabled: boolean): ConsoleLayout {
  const apps = useMemo(() => [...leaves(layout.leftSidebar), ...leaves(layout.rightSidebar), ...leaves(layout.main),
    ...layout.footer.filter((part): part is LayoutApp => typeof part !== "string")], [layout]);
  const owner = data.owner.value;
  const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
  const scope = useMemo(() => ({}), [data, apps, enabled]);
  const [publication, setPublication] = useState<{ scope: object; instance: string; installed: ReadonlySet<LayoutApp> }>();
  const retained = publication?.scope === scope && (!instance || publication.instance === instance) ? publication.installed : undefined;
  useEffect(() => {
    if (!enabled || !instance || !apps.length) return;
    let live = true;
    const reads = new Map<LayoutApp, Cancel>();
    const read = (app: LayoutApp) => {
      reads.get(app)?.cancel();
      const cancel = new Cancel();
      reads.set(app, cancel);
      void data.operations.artifactHistory(data.threadContext(app.threadId), app.name, undefined, { cancel, selectedInstance: instance }).then(out => {
        if (!live || cancel.cancelled) return;
        const installed = out.ok ? /^shellboy-app:(?:\/|[a-z]:[\\/]|\\\\)/i.test(out.value.latest.uri) : undefined;
        const absent = !out.ok && (out.error.kind === "invalid_response" || out.error.kind === "owner" && out.error.code === "target_unavailable");
        if (installed === undefined && !absent) return;
        setPublication(old => {
          const before = old?.scope === scope && old.instance === instance ? old.installed : undefined;
          if (!!before?.has(app) === !!installed) return old;
          const next = new Set(before);
          if (installed) next.add(app); else next.delete(app);
          return { scope, instance, installed: next };
        });
      });
    };
    const watches = [...new Set(apps.map(app => app.threadId))].map(id => data.watchHints(id, kind => {
      if (kind === "data") for (const app of apps) if (app.threadId === id) read(app);
    }));
    for (const app of apps) read(app);
    return () => { live = false; for (const read of reads.values()) read.cancel(); for (const watch of watches) watch?.close(); };
  }, [scope, data, apps, enabled, instance]);
  return useMemo(() => {
    if (!apps.length) return layout;
    const installed = retained ?? new Set<LayoutApp>();
    return { ...layout, leftSidebar: admit(layout.leftSidebar, installed), rightSidebar: admit(layout.rightSidebar, installed),
      main: admit(layout.main, installed), footer: layout.footer.filter(part => typeof part === "string" || installed.has(part)) };
  }, [apps, layout, retained]);
}

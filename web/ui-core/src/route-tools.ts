import { batch, computed, effect, untracked, type ReadonlySignal } from "@preact/signals-core";
import type { ShellboyData, ThreadContext } from "../../data/src";
import type { AppsModel } from "./apps";
import type { Branches } from "./branching";
import type { EmbeddingSetup } from "./embedding";
import type { Insights } from "./insights";
import type { ConnectionView } from "./model";
import { analyticsSection, settingsSection, type Route } from "./route";
import { CAPABILITY_CONNECTION_SETUP, type ConnectionSetup } from "./setup";

type Ports = { route: ReadonlySignal<Route>; connection: ReadonlySignal<ConnectionView>; data: ShellboyData;
  selectedThreadContext: ReadonlySignal<ThreadContext | undefined>; setup: ConnectionSetup; embedding: EmbeddingSetup;
  insights: Insights; apps: AppsModel; branches: Branches; navigate(route: Route): void };

export function bindRouteTools(ports: Ports) {
  const disposers: (() => void)[] = [];
  // Open Analytics reads from the route and period, not owner list hints.
  disposers.push(effect(() => {
    const route = ports.route.value;
    if (route.view !== "setup") {
      ports.setup.leave();
      ports.embedding.leave();
    }
    const owner = ports.data.owner.value;
    const connected = ports.connection.value === "connected" && owner.state === "connected";
    batch(() => {
      if (connected) ports.insights.observePeriodOwner(owner.info.instance_id);
      const section = connected && route.view === "analytics" ? analyticsSection(route) : undefined;
      ports.insights.activate(section, route.threadId === undefined ? undefined : ports.data.threadContext(route.threadId));
      if (section) ports.insights.ensureAnalytics(section);
      else if (connected && route.view === "settings") ports.insights.ensureSettings(settingsSection(route), ports.selectedThreadContext.value);
      else ports.insights.showing(undefined);
    });
  }));
  // Setup: with the capability, the file is read once per connection to the owner. If it has no
  // connection, the screen opens by itself, once, and only from the start of a session.
  disposers.push(
    effect(() => {
      if (ports.connection.value !== "connected" || !ports.data.capabilities.value.includes(CAPABILITY_CONNECTION_SETUP)) return;
      const probe = ports.setup.probe.peek();
      if (probe.state === "idle") void ports.setup.readFile();
      else if (ports.route.value.view === "setup") ports.setup.enter();
      if (ports.setup.needed.value && ports.route.peek().view === "conversation" && ports.setup.takeAutoShow()) ports.navigate({ view: "setup" });
    }),
  );
  // Apps read on opening the view. Open tabs stay open while other views show.
  disposers.push(
    effect(() => {
      const route = ports.route.value;
      if (route.view !== "apps") { ports.apps.leaveCatalogue(); return; }
      const owner = ports.data.sidebarOwner.value;
      if (owner !== undefined) ports.apps.ensure(route.threadId, owner);
    }),
    effect(() => {
      const route = ports.route.value;
      const owner = ports.data.owner.value;
      const connected = ports.connection.value === "connected" && owner.state === "connected";
      untracked(() => {
        if (route.view !== "apps" || !route.appName || !connected) { ports.apps.leaveLaunch(); return; }
        const name = route.appName;
        ports.apps.showLaunch(name, route.appQuery, !!route.appRouteInvalid, tab => {
          if (tab.query !== route.appQuery) ports.navigate({ view: "apps", appName: tab.name, appQuery: tab.query });
        });
      });
    }),
  );
  const selectedFamily = computed(() => {
    const view = ports.route.value.view;
    return ports.connection.value === "connected" && view === "branches" ? ports.selectedThreadContext.value?.threadId : undefined;
  });
  disposers.push(effect(() => {
    const id = selectedFamily.value;
    const owner = ports.data.owner.value;
    untracked(() => ports.branches.show(owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined, id, id !== undefined));
  }));
  disposers.push(ports.data.link.subscribe(event => {
    const id = selectedFamily.peek();
    if (!id || event.kind !== "frame") return;
    const frame = event.frame;
    if (frame.t === "resync") ports.branches.hint(id);
    else if (frame.t === "changed") ports.branches.hint(id, frame.thread_ids);
  }));
  // The route's node is applied when the route changes or the family first arrives, never on a re-read:
  // a message chosen on the graph stays chosen across event refreshes.
  let routedNode: string | undefined;
  disposers.push(
    effect(() => {
      const route = ports.route.value;
      if (route.view !== "branches") { routedNode = undefined; return; }
      const selected = ports.selectedThreadContext.value?.threadId;
      const scope = ports.branches.familyScope.value;
      if (!scope || ports.branches.family.value?.threadId !== selected) { routedNode = undefined; return; }
      // A cached family can paint on entry, but only the new read qualifies a deep-link target.
      if (ports.branches.state.value.loading) return;
      const key = JSON.stringify([scope, route.nodeId]);
      if (key === routedNode) return;
      routedNode = key;
      untracked(() => ports.branches.select(selected, route.nodeId));
    }),
  );
  return () => { for (const dispose of disposers) dispose(); ports.apps.leaveLaunch(); };
}

import { batch, computed, effect, untracked, type ReadonlySignal } from "@preact/signals-core";
import type { ShellboyData, ThreadContext } from "../../data/src";
import type { AppsModel, OpenApp } from "./apps";
import type { Branches } from "./branching";
import type { EmbeddingSetup } from "./embedding";
import type { Insights } from "./insights";
import type { ConnectionView } from "./model";
import { analyticsSection, settingsSection, type Route } from "./route";
import { CAPABILITY_CONNECTION_SETUP, type ConnectionSetup } from "./setup";

type Ports = { route: ReadonlySignal<Route>; connection: ReadonlySignal<ConnectionView>; data: ShellboyData;
  selectedThreadContext: ReadonlySignal<ThreadContext | undefined>; setup: ConnectionSetup; embedding: EmbeddingSetup;
  insights: Insights; apps: AppsModel; branches: Branches; navigate(route: Route): void; answerAddress(asked: Route, tab: OpenApp): void };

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
      if (connected) ports.insights.observePeriodOwner(owner.info.instance_id, ports.data.dataDir.value);
      const section = route.view === "analytics" ? analyticsSection(route) : undefined;
      ports.insights.activate(section, !section || route.threadId === undefined ? undefined : ports.data.threadContext(route.threadId), connected);
      if (section && connected) ports.insights.ensureAnalytics(section);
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
  let asked: Route | undefined;
  disposers.push(
    effect(() => {
      const route = ports.route.value;
      if (route.view !== "apps") { ports.apps.leaveCatalogue(); return; }
      const owner = ports.data.sidebarOwner.value;
      if (owner !== undefined) ports.apps.ensure(route.threadId, owner);
    }),
    // The route's App is asked for on every owner lifetime; a loss leaves the open detail as it is (Studio #679).
    effect(() => {
      const route = ports.route.value;
      ports.connection.value; ports.data.owner.value;
      untracked(() => {
        const left = route !== asked ? asked : undefined;
        asked = route;
        // An address that is left stops asking. A card's launch stays over the Conversation; where its answer goes is its own to settle.
        if (left?.appName) ports.apps.leaveLaunch(left.appName, left.appQuery);
        if (!route.appName) { if (left && route.view !== "conversation") ports.apps.leaveLaunch(); return; }
        ports.apps.showLaunch(route.appName, route.appQuery, !!route.appRouteInvalid, tab => ports.answerAddress(route, tab));
      });
    }),
  );
  // The route's Thread, also while Core is away: loss keeps the Branches body (Studio issue 651).
  const selectedFamily = computed(() => ports.route.value.view === "branches" ? ports.selectedThreadContext.value?.threadId : undefined);
  disposers.push(effect(() => {
    const id = selectedFamily.value;
    const node = ports.route.value.nodeId;
    // Branches reads the live instance and its data directory itself; a loss, a return or a move shows again.
    ports.data.owner.value; ports.data.ownerDataDir.value; ports.data.sidebarOwner.value;
    untracked(() => ports.branches.show(id, id !== undefined, node));
  }));
  disposers.push(ports.data.link.subscribe(event => {
    const id = selectedFamily.peek();
    if (!id || event.kind !== "frame") return;
    const frame = event.frame;
    if (frame.t === "resync") ports.branches.hint(id);
    else if (frame.t === "changed") ports.branches.hint(id, frame.thread_ids);
  }));
  return () => { for (const dispose of disposers) dispose(); ports.apps.leaveLaunch(); };
}

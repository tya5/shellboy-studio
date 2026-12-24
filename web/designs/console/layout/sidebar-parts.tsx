import { batch } from "@preact/signals-core";
import { type ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { OwnerContext } from "../../../data/src";
import type { DesignContext } from "../../../ui-core/src";
import type { ConsoleLayout, RequiredSidebarPart } from "../../../ui-core/src/layout";
import { AwaitingPlacement } from "../screens/Awaiting";
import { ThreadsHeading } from "../screens/AppFrame";
import { RemoteThreadList } from "../screens/OwnerSwitch";
import { OwnerLevel } from "../system/components/OwnerLevel";
import { ownerStateView } from "../system/components/StatusMark";
import { enrolledState } from "../../../ui-core/src/owner-switch";
import { LoadingRows } from "../system/components/LoadingRows";
import { OwnerThreadSelection } from "./owner-thread-selection";

import { Region, layoutApp, layoutAppsAvailable } from "./region";

type PartProps = { context: DesignContext; close(): void };
export type SidebarSlots = Record<RequiredSidebarPart, () => ComponentChildren>;

function ownerLabel(owner: OwnerContext, context: DesignContext) {
  return owner === context.model.data.ownerContext ? context.model.t.value("owners.local") : new URL(owner.endpoint).host;
}

function OwnerSection({ owner, context, children }: { owner: OwnerContext; context: DesignContext; children: ComponentChildren }) {
  const { model } = context;
  const local = owner === model.data.ownerContext;
  const [open, setOpen] = useState(local);
  const t = model.t.value;
  const name = ownerLabel(owner, context);
  const availability = local ? model.data.availability.value : undefined;
  const unavailable = availability === "ownerDown" || availability === "authNeeded" || (local && model.data.listMembership.value.error);
  const hasShownRows = local && (
    !!model.data.listMembership.value.members?.length || !!model.data.archiveMembership.value.members?.length
    || model.data.pinnedMembership.value.length > 0);
  const fold = { open, show: t("sidebar.expand"), hide: t("sidebar.collapse"), onToggle: () => setOpen(!open) };
  const note = unavailable && !hasShownRows ? <div class="side-note" role="status">{t(availability === "authNeeded" ? "owners.signIn" : "owners.unavailable")}</div> : null;
  const rows = !unavailable || hasShownRows ? children : null;
  // The owner level comes only from the bridge's hello, never from loading or connection state (Studio issue 600).
  // With one owner there is no level and this Studio's list is always open. Before the hello no Thread row can be read:
  // the list's own note stands in its place where the connection says why no hello comes (signed out, owner away),
  // else its Loading status; the bands and any owner level arrive together with the hello.
  const enrolled = context.owners ? context.owners.remote.value : null;
  if (enrolled === undefined) return <div class="sidebar-owner-section">{note ?? <LoadingRows label={t("common.loading")} rows={2} />}</div>;
  // The enrolled Studio's row keeps a state slot at its end; this Studio's state is the status bar's (Studio issue 608).
  const state = local || !context.owners ? undefined : ownerStateView(enrolledState(context.owners, model.enrolledAnswers), t);
  return enrolled ? <OwnerLevel name={name} fold={fold} state={state}>{note}{rows}</OwnerLevel>
    : <div class="sidebar-owner-section">{note}{rows}</div>;
}

type SidebarProps = PartProps & { slots: SidebarSlots; selection: ComponentChildren };
const catalogue = {
  "thread-tools": ({ context, slots }: SidebarProps) => context.owners?.selected.value ? null : slots["thread-tools"](),
  "thread-list": ({ context, slots }: SidebarProps) => {
    const {model, owners} = context;
    const data = model.data;
    const owner = data.ownerContext;
    return <OwnerSection owner={owner} context={context}>
      <OwnerThreadSelection.Provider value={{ active: !owners?.selected.value, threadContext: id => data.threadContext(id),
        open: thread => {
          if (thread.owner !== owner) return;
          batch(() => { owners?.selectLocal(); model.openThread(thread.threadId); });
        } }}>
        {slots["thread-list"]()}
      </OwnerThreadSelection.Provider>
    </OwnerSection>;
  },
  "remote-thread-list": ({ context, close }: SidebarProps) => {
    const owners = context.owners;
    const owner = owners?.remote.value;
    return owners && owner ? <OwnerSection key={owner.endpoint} owner={owner} context={context}>
      <RemoteThreadList context={context} owners={owners} owner={owner} close={close} />
    </OwnerSection> : null;
  },
  awaiting: ({context, close}: SidebarProps) => {
    const {model, owners} = context;
    const remote = owners?.remote.value;
    return owners && remote ? <AwaitingPlacement model={model} local={model.data.ownerContext}
      owners={owners} remote={remote} close={close} /> : null;
  },
};

const threadsParts: ReadonlySet<string> = new Set<RequiredSidebarPart | "remote-thread-list">(["thread-tools", "thread-list", "remote-thread-list"]);

export function SidebarParts({parts, ...props}: SidebarProps & { parts: ConsoleLayout["leftSidebar"] }) {
  const { context } = props;
  const t = context.model.t.value;
  const remote = context.owners?.remote.value;
  const sections = {
    "thread-tools": { label: t("layout.threadTools"), available: !context.owners?.selected.value },
    "thread-list": { label: ownerLabel(context.model.data.ownerContext, context), available: true },
    "remote-thread-list": { label: remote ? ownerLabel(remote, context) : "", available: !!remote },
    awaiting: { label: t("sidebar.needsYou"), available: !!remote },
  };
  return <Region nodes={parts} label={t("layout.container")} describe={part => ({ id: part, label: sections[part].label })}
    available={part => sections[part].available} appAvailable={layoutAppsAvailable(context)}
    app={spec => layoutApp(context, spec)} render={part => {
      const Part = catalogue[part];
      return <Part {...props} />;
    }}
    // The Threads parts form one section per run of adjacent parts; its heading and selection menu belong to the first run only.
    // An App leaf and Awaiting are top-level siblings, never inside it (#575).
    // In each scope (the region or one tab page) the first run is the Threads section with the heading; only an exposed scope renders it,
    // and only the owner scope's heading carries the id and the leading extent, so the id is never on two elements.
    runs={{ is: part => threadsParts.has(part), wrap: (children, { first, visible, owner }) => first && visible
      ? <section data-sidebar-section="threads" aria-labelledby={owner ? "sidebar-thread-list-heading" : undefined}><ThreadsHeading t={t} selection={props.selection} owner={owner} />{children}</section>
      : <div data-sidebar-section="threads">{children}</div> }} />;
}

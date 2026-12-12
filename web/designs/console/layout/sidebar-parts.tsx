import { batch } from "@preact/signals-core";
import { type ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { OwnerContext } from "../../../data/src";
import type { DesignContext } from "../../../ui-core/src";
import type { ConsoleLayout, RequiredSidebarPart } from "../../../ui-core/src/layout";
import { AwaitingPlacement } from "../screens/Awaiting";
import { RemoteThreadList } from "../screens/OwnerSwitch";
import { ThreadGroup } from "../system/components/ThreadGroup";
import { OwnerThreadSelection } from "./owner-thread-selection";

import { Region, layoutApp } from "./region";

type PartProps = { context: DesignContext; close(): void };
export type SidebarSlots = Record<RequiredSidebarPart, () => ComponentChildren>;

function OwnerSection({ owner, context, children }: { owner: OwnerContext; context: DesignContext; children: ComponentChildren }) {
  const { model } = context;
  const local = owner === model.data.ownerContext;
  const [open, setOpen] = useState(local);
  const t = model.t.value;
  const name = local ? t("owners.local") : new URL(owner.endpoint).host;
  const availability = local ? model.data.availability.value : undefined;
  const unavailable = availability === "ownerDown" || availability === "authNeeded" || (local && model.data.threadList.value.error);
  const fold = { open, show: t("sidebar.expand"), hide: t("sidebar.collapse"), showLabel: t("sidebar.expandGroup", { name }),
    hideLabel: t("sidebar.collapseGroup", { name }), onToggle: () => setOpen(!open) };
  return <div class="sidebar-owner-section"><ThreadGroup label={name} verbatim count={null} fold={fold}>
    {open ? unavailable ? <div class="side-note" role="status">{t(availability === "authNeeded" ? "owners.signIn" : "owners.unavailable")}</div> : children : null}
  </ThreadGroup></div>;
}

type SidebarProps = PartProps & { slots: SidebarSlots };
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

export function SidebarParts({parts, ...props}: SidebarProps & { parts: ConsoleLayout["leftSidebar"] }) {
  const t = props.context.model.t.value;
  return <Region nodes={parts} t={t} label={part => part === "awaiting" ? t("sidebar.needsYou") : part === "remote-thread-list" ? t("threads.title") : t("threads.title")}
    app={spec => layoutApp(props.context, spec)} render={part => {
      const Part = catalogue[part];
      return <Part {...props} />;
    }} />;
}

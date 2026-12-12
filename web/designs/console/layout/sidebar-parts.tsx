import { Fragment, type ComponentChildren, type ComponentType } from "preact";
import type { DesignContext } from "../../../ui-core/src";
import type { ConsoleLayout, OptionalSidebarPart, RequiredSidebarPart } from "../../../ui-core/src/layout";
import { AwaitingPlacement } from "../screens/Awaiting";
import { OwnerPicker, RemoteThreadList } from "../screens/OwnerSwitch";

type PartProps = { context: DesignContext; close(): void };
export type SidebarSlots = Record<RequiredSidebarPart, () => ComponentChildren>;

const catalogue = {
  "owner-picker": ({context}: PartProps) => {
    const owners = context.owners;
    const remote = owners?.remote.value;
    return owners && remote ? <OwnerPicker remote={remote} selected={owners.selected.value}
      select={owner => owners.select(owner)} t={context.model.t.value} /> : null;
  },
  awaiting: ({context, close}: PartProps) => {
    const {model, owners} = context;
    const remote = owners?.remote.value;
    return owners && remote ? <AwaitingPlacement model={model} local={model.data.ownerContext}
      owners={owners} remote={remote} close={close} /> : null;
  },
} satisfies Record<OptionalSidebarPart, ComponentType<PartProps>>;

export function SidebarParts({parts, slots, context, close}: PartProps & {
  parts: ConsoleLayout["leftSidebar"]; slots: SidebarSlots;
}) {
  const owners = context.owners;
  const remote = owners?.selected.value;
  return <>{parts.map(part => {
    // App leaves are allocated separately after the fixed sidebar parts.
    if (typeof part !== "string") return null;
    switch (part) {
      case "thread-list":
        return <Fragment key={part}>{remote && owners ? <RemoteThreadList context={context} owners={owners} close={close} /> : slots[part]()}</Fragment>;
      case "thread-tools":
        return remote ? null : <Fragment key={part}>{slots[part]()}</Fragment>;
      default: {
        const Part = catalogue[part];
        return <Part key={part} context={context} close={close} />;
      }
    }
  })}</>;
}

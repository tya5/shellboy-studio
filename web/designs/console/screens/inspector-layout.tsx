import type { ComponentChildren, ComponentProps } from "preact";
import { useContext } from "preact/hooks";
import type { ThreadContext } from "../../../data/src";
import type { RightPanelTab } from "../../../ui-core/src/model";
import { Section } from "../system/section/Section";
import { SectionPage, SectionPages } from "../system/section/navigation";
import { Inspector } from "../system/components";

export type InspectorSection = ComponentProps<typeof Section>;
export type ThreadPart = (context: ThreadContext) => InspectorSection | readonly InspectorSection[] | null;

function BoundPart({ context, bind }: { context: ThreadContext; bind: ThreadPart }) {
  const publication = bind(context);
  const sections: readonly InspectorSection[] = !publication ? [] : "spec" in publication ? [publication] : publication;
  return <>{sections.map(props => <Section key={props.subject} {...props} />)}</>;
}
export type InspectorLayout<Part extends string> = Readonly<Record<RightPanelTab, readonly Part[]>>;

export const conversationInspectorLayout = {
  decisions: ["for-you", "thread-requests"],
  work: ["work", "direct-children"],
  outputs: ["outputs"],
  thread: ["usage", "settings", "automation"],
} as const satisfies InspectorLayout<string>;

export type InspectorPart = (typeof conversationInspectorLayout)[RightPanelTab][number];

/** A tab's first card outside the Section contract (the recovery wait); hidden while a Section list is drilled in. */
function InspectorLead({ children }: { children: ComponentChildren }) {
  return useContext(SectionPage)?.active ? null : <>{children}</>;
}

/** Layout only. Each registered publisher returns only typed Section descriptors. */
export function InspectorTab<Part extends string>({ context, sections, parts, lead }: {
  context: ThreadContext; sections: readonly Part[]; parts: Readonly<Record<Part, ThreadPart>>; lead?: ComponentChildren;
}): ComponentChildren {
  return <Inspector><SectionPages><InspectorLead>{lead}</InspectorLead>{sections.map(id => <BoundPart key={id} context={context} bind={parts[id]} />)}</SectionPages></Inspector>;
}

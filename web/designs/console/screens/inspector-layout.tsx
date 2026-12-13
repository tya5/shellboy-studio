import type { ComponentChildren, ComponentProps } from "preact";
import type { ThreadContext } from "../../../data/src";
import type { RightPanelTab } from "../../../ui-core/src/model";
import { Section, SectionPages } from "../system/components/Section";
import { Inspector } from "../system/components";

export type InspectorSection = ComponentProps<typeof Section> & { key?: string | number };
export type ThreadPart = (context: ThreadContext) => InspectorSection | readonly InspectorSection[] | null;

function BoundPart({ context, bind }: { context: ThreadContext; bind: ThreadPart }) {
  const publication = bind(context);
  const sections: readonly InspectorSection[] = !publication ? [] : "title" in publication ? [publication] : publication;
  return <>{sections.map(({ key, ...props }) => <Section key={key ?? props.title} {...props} inspectorHeading />)}</>;
}
export type InspectorLayout<Part extends string> = Readonly<Record<RightPanelTab, readonly Part[]>>;

export const conversationInspectorLayout = {
  decisions: ["for-you", "thread-requests"],
  work: ["work", "direct-children"],
  outputs: ["outputs"],
  thread: ["usage", "settings", "automation"],
} as const satisfies InspectorLayout<string>;

export const conversationInspectorChildren = { settings: ["automation"] } as const;

export type InspectorPart = (typeof conversationInspectorLayout)[RightPanelTab][number]
  | (typeof conversationInspectorChildren)["settings"][number];

/** Layout only. A section is independently bound by its registered component. */
export function InspectorTab<Part extends string>({ context, sections, parts }: {
  context: ThreadContext; sections: readonly Part[]; parts: Readonly<Record<Part, ThreadPart>>;
}): ComponentChildren {
  return <Inspector><SectionPages>{sections.map(id => {
    return <BoundPart key={id} context={context} bind={parts[id]} />;
  })}</SectionPages></Inspector>;
}

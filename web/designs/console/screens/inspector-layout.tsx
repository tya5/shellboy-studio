import type { ComponentChildren, ComponentType } from "preact";
import type { ThreadContext } from "../../../data/src";
import type { RightPanelTab } from "../../../ui-core/src/model";
import { SectionPages } from "../system/components/Section";
import { Inspector } from "../system/components";

export type ThreadPart = ComponentType<{ context: ThreadContext }>;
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
    const Section: ThreadPart = parts[id];
    return <Section key={id} context={context} />;
  })}</SectionPages></Inspector>;
}

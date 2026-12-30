import type { ComponentProps } from "preact";
import { Conversation } from "../screens/Conversation";

export function FixtureConversation(props: Omit<ComponentProps<typeof Conversation>, "surface" | "panelPlacement"> & Partial<Pick<ComponentProps<typeof Conversation>, "panelPlacement">>) {
  return <Conversation panelPlacement="dock" {...props} surface={props.model.surface.value} />;
}

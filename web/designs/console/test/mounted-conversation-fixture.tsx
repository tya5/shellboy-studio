import type { ComponentProps } from "preact";
import { Conversation } from "../screens/Conversation";

export function FixtureConversation(props: Omit<ComponentProps<typeof Conversation>, "surface">) {
  return <Conversation {...props} surface={props.model.surface.value} />;
}

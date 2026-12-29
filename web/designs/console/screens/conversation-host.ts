import { createContext } from "preact";
import type { ConversationBinding } from "../../../ui-core/src/conversation-binding";

export const MountedConversation = createContext<ConversationBinding | undefined>(undefined);
export const ConversationComposerFocus = createContext<() => HTMLElement | null>(() => null);

import type { ConversationDisplayPlan } from "../../../ui-core/src/conversation-display-plan";
import type { ConversationItem } from "./ConversationItems";

type AssistantTextMembership = "message" | "live-presence" | "empty-saved" | "content-unavailable";
export function assistantTextMembership(item: ConversationItem): AssistantTextMembership {
  const source=item.source;
  if(source.kind!=="text"||typeof source.text!=="string")return "message";
  if(source.text.length > 0 && "domain" in source)return "live-presence";
  if(source.text.length === 0)return source.textComplete===true?"empty-saved":"content-unavailable";
  return "message";
}

// An accepted entry gates its own content; broad coverage is not authority for a body.
export function acceptedHistoryItems<C>(entries: ConversationDisplayPlan<C>["entries"]) {
  const planByKey = new Map<string, { entry: (typeof entries)[number]; membership: AssistantTextMembership; livePresence: boolean }>();
  const planItems = entries.map(entry => {
    const { item, body, presentationContainer } = entry;
    const membership = assistantTextMembership(item);
    planByKey.set(item.key, { entry, membership: body.kind === "unavailable" ? "content-unavailable" : membership,
      livePresence: membership === "live-presence" });
    return { ...item, presentationContainer };
  });
  return { planByKey, planItems };
}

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
export function acceptedHistoryItems(items: readonly ConversationItem[], entries: ConversationDisplayPlan["entries"]) {
  const planByKey = new Map(entries.map(entry => [entry.item.key, entry]));
  const planItems = entries.map(({ item, presentationContainer }) => ({ ...item, presentationContainer }));
  const membership = new Map(items.map(item => {
    const body = planByKey.get(item.key)?.body;
    return [item.key, body?.kind === "unavailable" ? "content-unavailable" : assistantTextMembership(item)] as const;
  }));
  return { planByKey, planItems, membership };
}

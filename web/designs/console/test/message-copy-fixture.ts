import type { HistoryItem } from "../../../data/src";

export const instruction = "Verify the **query plan**.";
export const code = '  printf "%s\\n" "a < b"\n\n';
export const reply = `Use the **saved command** below.\n\n\`\`\`sh\n${code}\`\`\`\n\nThat is the complete example.`;

export const copyNodes: HistoryItem[] = [
  { node_id: "copy-partial", kind: "assistant_response", selection: { ordinal: 0 },
    items: [{ kind: "text", item_identity: "partial-text", text: "This reply is incomplete.", text_complete: false }] },
  { node_id: "copy-user", kind: "user", selection: { ordinal: 1 },
    items: [{ kind: "text", item_identity: "user-text", text: instruction, text_complete: true }] },
  { node_id: "copy-reply", kind: "assistant_response", selection: { ordinal: 2 },
    items: [{ kind: "text", item_identity: "reply-text", text: reply, text_complete: true }] },
];

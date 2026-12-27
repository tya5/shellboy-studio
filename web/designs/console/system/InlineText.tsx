/** Text and inline code, never HTML. */
export type InlineText = readonly { readonly kind: "text" | "code"; readonly text: string }[];

export function richText(text: string): InlineText {
  return text.split("`").map((part, index) => ({ kind: index % 2 ? "code" : "text", text: part }));
}

export function InlineSentence({ parts }: { parts: InlineText }) {
  return <>{parts.map((part, index) => part.kind === "code" ? <code key={index}>{part.text}</code> : part.text)}</>;
}

export function Rich({ text }: { text: string }) {
  return <InlineSentence parts={richText(text)} />;
}

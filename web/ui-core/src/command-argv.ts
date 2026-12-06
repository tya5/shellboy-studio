/** One-line literal argv; neither a shell nor an agent-specific parser. */
export function parseCommand(text: string): string[] | undefined {
  const words: string[] = [];
  let word = "";
  let quote = "";
  let started = false;
  if (/[\r\n\0]/.test(text)) return;
  for (const c of text) {
    if (quote) {
      if (c === quote) quote = "";
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      started = true;
    } else if (/\s/.test(c)) {
      if (started) words.push(word);
      word = "";
      started = false;
    } else {
      word += c;
      started = true;
    }
  }
  if (quote) return;
  if (started) words.push(word);
  return words[0]?.trim() ? words : undefined;
}

export function displayCommand(value: unknown): string | undefined {
  if (!Array.isArray(value) || !value.length) return;
  const words: string[] = [];
  for (const arg of value) {
    if (typeof arg !== "string" || /[\r\n\0]/.test(arg)) return;
    if (arg && !/[\s"']/.test(arg)) words.push(arg);
    else if (!arg.includes('"')) words.push(`"${arg}"`);
    else if (!arg.includes("'")) words.push(`'${arg}'`);
    else return;
  }
  const text = words.join(" ");
  return parseCommand(text) ? text : undefined;
}

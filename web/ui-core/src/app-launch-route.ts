export type LaunchValues = Readonly<Record<string, string>>;

export type LaunchQuery = { ok: true; values: LaunchValues } | { ok: false };

// Decode strictly: URLSearchParams accepts malformed escapes and silently replaces bad UTF-8.
export function parseLaunchQuery(query: string): LaunchQuery {
  if (new TextEncoder().encode(query).length > 4096) return { ok: false };
  const fields = new Map<string, string>();
  if (query) {
    try {
      for (const pair of query.split("&")) {
        const separator = pair.indexOf("=");
        if (separator < 1) return { ok: false };
        const key = decodeURIComponent(pair.slice(0, separator));
        const value = decodeURIComponent(pair.slice(separator + 1));
        if (!/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(key) || fields.has(key)) return { ok: false };
        fields.set(key, value);
      }
    } catch {
      return { ok: false };
    }
  }
  return { ok: true, values: Object.fromEntries(fields) };
}

// Callers pass the order read from the manifest, not the incoming URL order.
export function formatLaunchQuery(order: readonly string[], values: LaunchValues): string {
  return order.filter(key => Object.hasOwn(values, key))
    .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(values[key]!)}`).join("&");
}

export function parsePortableAppLink(href: string): { folder: string; values: LaunchValues } | undefined {
  const match = /^#\/apps\/([^/?#]+)(?:\?([^#]*))?$/.exec(href);
  if (!match?.[1]) return undefined;
  try {
    const folder = decodeURIComponent(match[1]);
    if (!folder || /[/\\\u0000-\u001f]/.test(folder) || folder === "." || folder === "..") return undefined;
    const parsed = parseLaunchQuery(match[2] ?? "");
    return parsed.ok ? { folder, values: parsed.values } : undefined;
  } catch { return undefined; }
}

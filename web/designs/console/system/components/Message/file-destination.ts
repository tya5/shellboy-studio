const drive = /^[a-z]:[/\\]/i;

function absolute(path: string): boolean {
  return path.startsWith("/") || drive.test(path);
}

function ordinary(path: string): boolean {
  return !/^[\\/]{2}/.test(path) && !/[\x00-\x1f\x7f]/.test(path)
    && (drive.test(path) ? !path.slice(2).includes(":") : !path.includes(":"));
}

/** Parse only a Markdown destination, never prose or a browser-resolved URL. */
export function fileDestination(href: string): string | undefined {
  if (!href || href.startsWith("?") || href.startsWith("#")) return;
  const hash = href.indexOf("#");
  if (hash !== -1 && !/^#L[1-9][0-9]*$/.test(href.slice(hash))) return;
  const encoded = hash === -1 ? href : href.slice(0, hash);
  if (encoded.includes("?")) return;
  try {
    const path = decodeURIComponent(encoded);
    if (!ordinary(path) || !path || path === "." || path === "..") return;
    return path;
  } catch { return; }
}

export function resolveFileDestination(path: string, recordedCwd?: string): string | undefined {
  if (absolute(path)) return path;
  if (!recordedCwd || !absolute(recordedCwd) || !ordinary(recordedCwd) || /^[\\/]/.test(path)) return;
  if (!drive.test(recordedCwd) && path.includes("\\")) return;
  return `${recordedCwd.replace(/[/\\]+$/, "")}/${path}`;
}

const refusal = ["invalid_path", "missing_file", "permission_denied", "unavailable", "download_too_large",
  "folder_not_downloadable", "remote_core", "reveal_failed", "native_completion_unconfirmed",
  "owner_changed", "busy", "forbidden"] as const;
export type FileLinkReason = typeof refusal[number];
export type FileLinkResult =
  | { kind: "opened" | "revealed" }
  | { kind: "download" | "open_failed_download"; file: Blob; name: string }
  | { kind: "refused"; reason: FileLinkReason };

export type FileLinkIntent = "open" | "reveal";

export async function openFileLink(instance: string, path: string, intent: FileLinkIntent, signal: AbortSignal): Promise<FileLinkResult> {
  const response = await fetch("/file-link", {
    method: "POST", credentials: "same-origin", cache: "no-store", signal,
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ instance, path, intent }),
  });
  const kind = response.headers.get("x-studio-file-outcome");
  if (response.ok && (kind === "download" || kind === "open_failed_download")) {
    const encoded = /;\s*filename\*=UTF-8''([^;]+)$/i.exec(response.headers.get("content-disposition") ?? "")?.[1];
    const name = encoded ? decodeURIComponent(encoded).replace(/[/\\]/g, "_") : "download";
    return { kind, file: await response.blob(), name };
  }
  const json = await response.json();
  if (response.ok && (json?.kind === "opened" || json?.kind === "revealed")) return { kind: json.kind };
  const reason = refusal.find(reason => reason === json?.reason);
  return { kind: "refused", reason: reason ?? "unavailable" };
}

export function saveFileLinkDownload(file: Blob, name: string): void {
  const href = URL.createObjectURL(file);
  try { handOffDownload(href, name); }
  finally { setTimeout(() => URL.revokeObjectURL(href), 0); }
}

export function handOffDownload(href: string, name: string): void {
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  document.body.append(link);
  try { link.click(); }
  finally { link.remove(); }
}

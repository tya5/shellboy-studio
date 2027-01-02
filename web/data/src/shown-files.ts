import type { FileLinkReason } from "./file-links";
import type { PageFileEffects } from "./thread-export";

const ROUTES = ["message-file", "artifact-file", "attachment-image"] as const;
/**
 * The bridge's address of a file a Thread shows (`src/shown_file.rs`): an image answers as itself, and `?save` is any
 * file as the browser's own download.
 */
export type ShownFileUrl = `/${typeof ROUTES[number]}/${string}`;

export function shownFileUrl(route: typeof ROUTES[number], ...parts: string[]): ShownFileUrl {
  return `/${route}/${parts.map(encodeURIComponent).join("/")}`;
}

export const isShownFile = (src: string): src is ShownFileUrl => ROUTES.some(route => src.startsWith(`/${route}/`));

/** Saving a shown file: one question first, so that a refusal is said in Studio, then the browser streams it to disk. */
export class ShownFiles {
  constructor(private readonly browser?: PageFileEffects) {}

  /** Why the bridge would not give the file now; undefined when it would. Rejects when the bridge is out of reach. */
  async refusal(url: ShownFileUrl, signal: AbortSignal): Promise<FileLinkReason | undefined> {
    if (!this.browser) return "forbidden";
    const { ok, status } = await this.browser.request(`${url}?save`, { method: "HEAD", credentials: "same-origin", cache: "no-store", signal });
    if (ok) return undefined;
    switch (status) {
      case 400: return "invalid_path";
      case 403: return "permission_denied";
      case 404: return "missing_file";
      case 409: return "owner_changed";
      case 503: case 504: return "busy";
      default: return "unavailable";
    }
  }

  /** `address` gives the file's address at each moment: the browser gets the one after the question, which may be a newer connection's. */
  async save(address: () => ShownFileUrl | undefined, signal: AbortSignal): Promise<FileLinkReason | undefined> {
    const asked = address();
    const refused = asked ? await this.refusal(asked, signal).catch(() => "unavailable" as const) : "unavailable";
    if (refused || signal.aborted) return refused;
    const given = address();
    if (!given) return "unavailable";
    this.browser?.download(`${given}?save`, "");
  }
}

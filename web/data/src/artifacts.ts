import { ownsThread, type OwnerContext, type ThreadContext } from "./owner-context";
import { PageRun } from "./page-run";
import type { ArtifactSummary, ArtifactVersionStamp } from "./protocol";
import type { ShellboyData } from "./store";

export class ArtifactObservation {
  readonly list: PageRun<ArtifactSummary>;
  readonly history: PageRun<ArtifactVersionStamp, ArtifactSummary>;

  constructor(private readonly data: ShellboyData) {
    this.list = new PageRun(data, row => row.artifact_id, "Invalid artifact continuation");
    this.history = new PageRun(data, row => row.version, "Invalid artifact version continuation");
  }

  observeList(thread: ThreadContext): () => void {
    return this.list.observe(thread, async (cursor, cancel, lease) => {
      const out = await this.data.operations.artifactList(thread, cursor, { cancel, retain: { scope: thread.threadId, lease } });
      return out.ok ? { ok: true, value: { page: out.value } } : out;
    });
  }

  observeHistory(thread: ThreadContext, artifact: string): () => void {
    return this.history.observe(thread, async (cursor, cancel, lease) => {
      const out = await this.data.operations.artifactHistory(thread, artifact, cursor, { cancel, retain: { scope: thread.threadId, lease } });
      if (!out.ok) return out;
      const { versions: page, ...header } = out.value;
      return { ok: true, value: { page, header } };
    });
  }

  close(): void { this.list.close(); this.history.close(); }
}

export const CAPABILITY_ARTIFACTS = "artifact.list.page";

export interface ArtifactContentTarget { thread: ThreadContext; artifact_id: string; version: number }

export type ArtifactRevealPlatform = "finder" | "explorer" | "folder";
export type ArtifactRevealError = "not_local" | "unknown_artifact" | "file_unavailable" | "busy" | "reveal_failed";

export async function artifactRevealPlatform(signal: AbortSignal): Promise<ArtifactRevealPlatform | undefined> {
  const response = await fetch("/artifact-reveal", { credentials: "same-origin", cache: "no-store", signal });
  if (!response.ok) return;
  const { platform } = await response.json();
  if (platform === "finder" || platform === "explorer" || platform === "folder") return platform;
}

/** Same-origin artifact actions for this store, not an HTTP route to another owner. */
export class ArtifactFiles {
  constructor(private readonly owner: OwnerContext) {}

  /** The bridge resolves this key against the owner; this call never accepts a path. */
  async artifactContent(target: ArtifactContentTarget, action: "preview" | "open", signal?: AbortSignal): Promise<Response> {
    if (!ownsThread(this.owner, target.thread)) throw new Error("Artifact belongs to a different owner context");
    return fetch("/artifact-content", {
      method: "POST", credentials: "same-origin", cache: "no-store", signal,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ thread_id: target.thread.threadId, artifact_id: target.artifact_id, version: target.version, action }),
    });
  }

  async revealArtifact(target: ArtifactContentTarget, signal: AbortSignal): Promise<ArtifactRevealError | undefined> {
    if (!ownsThread(this.owner, target.thread)) return "not_local";
    const response = await fetch("/artifact-reveal", {
      method: "POST", credentials: "same-origin", cache: "no-store", signal,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ thread_id: target.thread.threadId, artifact_id: target.artifact_id, version: target.version }),
    });
    if (response.status === 204) return;
    const { code } = await response.json();
    switch (code) {
      case "not_local": case "unknown_artifact": case "file_unavailable": case "busy": return code;
      default: return "reveal_failed";
    }
  }
}

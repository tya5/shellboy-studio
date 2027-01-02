import type { PageFileEffects } from "./thread-export";
import { type BoundThread, type OwnerBinding, type ThreadContext } from "./owner-context";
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
    return this.list.share(thread, async (cursor, cancel, lease) => {
      const out = await this.data.operations.artifactList(thread, cursor, { cancel, retain: { scope: thread.threadId, lease } });
      return out.ok ? { ok: true, value: { page: out.value } } : out;
    }, true, "retain-on-disconnect");
  }

  observeHistory(thread: ThreadContext, artifact: string): () => void {
    return this.history.observe(thread, async (cursor, cancel, lease) => {
      const out = await this.data.operations.artifactHistory(thread, artifact, cursor, { cancel, retain: { scope: thread.threadId, lease } });
      if (!out.ok) return out;
      const { versions: page, ...header } = out.value;
      return { ok: true, value: { page, header } };
    }, { transport: "retain-on-disconnect" });
  }

  close(): void { this.list.close(); this.history.close(); }
}

export const CAPABILITY_ARTIFACTS = "artifact.list.page";

type ArtifactKey = { artifact_id: string; version: number };
export type ArtifactContentTarget = ArtifactKey & { thread: ThreadContext };

export type ArtifactRevealPlatform = "finder" | "explorer" | "folder";
export type ArtifactRevealError = "not_local" | "unknown_artifact" | "file_unavailable" | "busy" | "reveal_failed";

/** Same-origin artifact actions for this store, not an HTTP route to another owner. */
export class ArtifactFiles {
  constructor(private readonly binding: OwnerBinding, private readonly request?: PageFileEffects["request"]) {}

  async revealPlatform(signal: AbortSignal): Promise<ArtifactRevealPlatform | undefined> {
    if (!this.request) return;
    const response = await this.request("/artifact-reveal", { credentials: "same-origin", cache: "no-store", signal });
    if (!response.ok) return;
    const { platform } = await response.json();
    if (platform === "finder" || platform === "explorer" || platform === "folder") return platform;
  }

  /** The bridge resolves this key against the owner; this call never accepts a path. */
  async artifactContent({ thread, ...key }: ArtifactContentTarget, action: "preview" | "open", signal?: AbortSignal): Promise<Response> {
    return this.binding.thread(thread, bound => this.content(bound, key, action, signal), () => {
      throw new Error("Artifact belongs to a different owner context");
    });
  }

  private content(thread: BoundThread, key: ArtifactKey, action: "preview" | "open", signal?: AbortSignal): Promise<Response> {
    if (!this.request) return Promise.reject(new Error("Artifact content is unavailable"));
    return this.request("/artifact-content", {
      method: "POST", credentials: "same-origin", cache: "no-store", signal,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ thread_id: thread.threadId, artifact_id: key.artifact_id, version: key.version, action }),
    });
  }

  async revealArtifact({ thread, ...key }: ArtifactContentTarget, signal: AbortSignal): Promise<ArtifactRevealError | undefined> {
    return this.binding.thread(thread, bound => this.reveal(bound, key, signal), () => "not_local" as const);
  }

  private async reveal(thread: BoundThread, key: ArtifactKey, signal: AbortSignal): Promise<ArtifactRevealError | undefined> {
    if (!this.request) return "not_local";
    const response = await this.request("/artifact-reveal", {
      method: "POST", credentials: "same-origin", cache: "no-store", signal,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ thread_id: thread.threadId, artifact_id: key.artifact_id, version: key.version }),
    });
    if (response.status === 204) return;
    const { code } = await response.json();
    switch (code) {
      case "not_local": case "unknown_artifact": case "file_unavailable": case "busy": return code;
      default: return "reveal_failed";
    }
  }
}

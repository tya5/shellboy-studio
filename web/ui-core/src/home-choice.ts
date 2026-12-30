import type { HomeProfile } from "./home-profile";

export const HOME_SLUG = /^[a-z0-9][a-z0-9-]{0,31}(?![\s\S])/;
export const HOME_DIGEST = /^[a-f0-9]{64}(?![\s\S])/;
export const MAX_HOME_SELECTION_BYTES = 16 * 1024;

export type HomeOffer = Readonly<{ slug: string; digest: string; label: string }>;
export type HomeCandidate = Readonly<{ slug: string; digest: string; source: string; profile: HomeProfile }>;
export type HomeRecord = Readonly<{
  version: 1; slug: string; digest: string; source: string; schedule_thread_id?: string;
}>;
export type HomeChoice =
  | { kind: "standard"; revision: "standard" }
  | { kind: "broken"; revision: string }
  | { kind: "kept"; revision: string; record: HomeRecord; profile: HomeProfile };
/** `directory` is the data directory the person decided for; a bridge serving another one refuses the write as stale. */
export type HomeWrite =
  | Readonly<{ kind: "keep"; directory: string; revision: string; record: HomeRecord }>
  | Readonly<{ kind: "reset"; directory: string; revision: string }>;
export type HomeRefusal = "unauthorized" | "forbidden" | "invalid_slug" | "missing" | "too_large"
  | "invalid_format" | "invalid_digest" | "invalid_thread" | "unavailable" | "busy";
export type HomeRead<T> = { kind: "read"; value: T } | { kind: "refused"; reason: HomeRefusal };
export type HomeWriteResult =
  | { kind: "saved"; choice: HomeChoice }
  | { kind: "refused"; reason: HomeRefusal }
  | { kind: "refused"; reason: "stale"; current: HomeChoice }
  | { kind: "observed"; read: HomeRead<HomeChoice> };
export interface HomeClient {
  tryOffer(offer: HomeOffer, signal?: AbortSignal): Promise<HomeRead<HomeCandidate>>;
  read(signal?: AbortSignal): Promise<HomeRead<HomeChoice>>;
  write(write: HomeWrite, signal?: AbortSignal): Promise<HomeWriteResult>;
}

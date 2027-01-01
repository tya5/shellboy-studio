import type { StartClient, StartRecord } from "../ui-core/src/start-selection";
import { choiceClient } from "./choice-http";

const named = (value: unknown): value is string => typeof value === "string" && !!value.trim();

export const createStartClient = (fetcher: typeof fetch = fetch): StartClient =>
  choiceClient<{ kind: "kept"; revision: string; record: StartRecord }, StartRecord>("/start-selection", 4096, (record, revision) => {
    const { version, artifact_id, title } = record;
    return version === 1 && named(artifact_id) && named(title) && Object.keys(record).length === 3
      ? { kind: "kept", revision, record: { version, artifact_id, title } } : undefined;
  }, fetcher);

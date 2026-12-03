import stepOrder from "./startup-steps.json";

export interface StartupProgressRecord {
  version: 1;
  instance_id: string;
  stage: string;
  stage_started_at_ms: number;
  last_progress_at_ms: number;
  interruption: string;
  work?: StartupWork | null;
  settlement?: StartupWork | null;
  migration?: { version: number; current: number; total: number } | null;
  previous_stage_ms?: number | null;
  previous_migration_ms?: number | null;
  estimated_fraction_done?: number | null;
  estimated_remaining_ms?: number | null;
  estimate_source?: string | null;
}

interface StartupWork { unit: string; done: number; total?: number | null }
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
// The desktop bridge sends only records accepted by Core's validating reader.
// This guard recognizes the frame payload; it does not validate Core's estimates.
export function startupProgress(v: unknown): StartupProgressRecord | null {
  return object(v) && v.version === 1 && typeof v.instance_id === "string" && typeof v.stage === "string"
    ? v as unknown as StartupProgressRecord : null;
}

type Row = "preparing" | "opening" | "before" | "updating" | "after" | "settling" | "services";
export const startupSteps = stepOrder as readonly Row[];
type Detail = Row | "pragmas" | "validating" | "checking" | "other";
type Placement = { current: Row | null; detail: Detail };
const placementFor: Readonly<Record<string, Placement>> = {
  configuration: { current: "preparing", detail: "preparing" },
  owner_lock: { current: "preparing", detail: "preparing" },
  database: { current: "opening", detail: "opening" },
  database_pragmas: { current: null, detail: "pragmas" },
  database_validate: { current: null, detail: "validating" },
  database_migration: { current: "updating", detail: "updating" },
  // Core emits the same quick-check stage before an upgrade and on a fresh schema.
  database_quick_check: { current: null, detail: "checking" },
  database_foreign_keys: { current: "after", detail: "checking" },
  interrupted_work: { current: "settling", detail: "settling" },
  control: { current: "services", detail: "services" },
  endpoint: { current: "services", detail: "services" },
};

export function projectStartup(stage: string): Placement {
  return Object.hasOwn(placementFor, stage) ? placementFor[stage]! : { current: null, detail: "other" };
}

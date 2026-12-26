import type { OpError } from "../../../data/src";
import type { AppModel, MessageKey, SettingAdmission } from "../../../ui-core/src";
import { lastAcceptedPage } from "../../../ui-core/src/accepted-page";
import { settingsPreview, type ImportScope, type ImportedSettings, type SettingsImportFailure } from "../../../ui-core/src/settings-share";

type Read = AppModel["config"]["read"]["value"];
type Plan = ReturnType<typeof settingsPreview>;
type ApplyResult = Awaited<ReturnType<AppModel["config"]["applyChanges"]>>;
type Request = { id: number } & ({ kind: "file" } | { kind: "apply"; plan: Plan } | { kind: "key"; name: string });
export type ShareState = {
  sequence: number; open: boolean; file?: { name: string; imported: ImportedSettings };
  error?: [MessageKey, Record<string, string | number>?]; refusal?: { removal?: ImportScope; diagnostic?: string; error: OpError };
  removed: readonly ImportScope[]; omitted: readonly string[]; ack?: string; receipt?: { hash: string; wrote: boolean };
  skipped: readonly string[]; request?: Request;
};
export type ShareFacts = { read: Read; connected: boolean; supported: boolean; admission: SettingAdmission; saved: AppModel["config"]["lastSaved"]["value"] };
export type ShareIntent = { type: "toggle" | "reset" | "omitRefused" | "apply" | "export" | "start" }
  | { type: "pick"; file: File } | { type: "ack"; checked: boolean } | { type: "skip" | "unskip"; name: string }
  | { type: "key"; input: HTMLInputElement | null };
export type ShareEvent = Exclude<ShareIntent, { type: "key" | "pick" }> | { type: "pick" | "retire" } | { type: "key"; present: boolean }
  | { type: "fileResult"; id: number; name: string; result: { ok: true; settings: ImportedSettings } | { ok: false; error: SettingsImportFailure } }
  | { type: "applyResult"; id: number; result?: ApplyResult } | { type: "keyResult"; id: number; stored: boolean }
  | { type: "exportResult"; omitted?: string[] } | { type: "failed"; id: number };

export const initShare = (open: boolean): ShareState => ({ sequence: 0, open, removed: [], omitted: [], skipped: [] });
function reset(state: ShareState): ShareState {
  return { ...state, file: undefined, receipt: undefined, error: undefined, skipped: [], ack: undefined, refusal: undefined, removed: [] };
}

function importFailureMessage(error: SettingsImportFailure): ShareState["error"] {
  switch (error.kind) {
    case "too_large": return ["share.tooLarge"];
    case "read_failed": return ["share.readFailed"];
    case "invalid_utf8": return ["share.invalidUtf8"];
    case "nothing_importable": return ["share.nothingImportable"];
    case "syntax": return ["share.syntax", { line: error.line, column: error.column }];
    case "not_serializable": return ["share.notSerializable", { field: error.field }];
  }
}

export function projectShare(state: ShareState, input: ShareFacts) {
  const { read, supported, connected, admission, saved } = input;
  const saving = admission === "busy";
  const facts = read.value;
  const { file, removed, receipt, ack, skipped, refusal } = state;
  const hash = receipt?.hash;
  const accepted = lastAcceptedPage(read);
  const ready = supported && connected && !!accepted?.file.valid && !!accepted.file.contentHash;
  // Connected, but this instance has not confirmed the shown settings yet: nothing is sent, and nothing is said (#676).
  const held = ready && admission === "waiting";
  const locked = !!state.request || saving;
  const plan = file && facts ? settingsPreview(file.imported, facts, removed.map(({ sourcePath }) => sourcePath)) : undefined;
  const warningIdentity = plan?.routingIdentity;
  const needsConfirmation = !!warningIdentity && ack !== warningIdentity;
  const confirmed = !!receipt && ready && facts?.file.contentHash === hash && (!receipt.wrote || saved?.hash === hash);
  const values = facts?.file.values;
  const defaultConnection = typeof values?.default_connection === "string" ? values.default_connection : undefined;
  const defaultModel = typeof values?.default_model === "string" ? values.default_model : undefined;
  const defaultSource = defaultConnection ? facts?.file.credentialSource?.[defaultConnection] : undefined;
  const keys = plan?.connectionNames ?? [];
  const next = confirmed ? [...keys.filter(name => name === defaultConnection), ...keys.filter(name => name !== defaultConnection)].find(name => {
    const source = facts?.file.credentialSource?.[name];
    return source !== "env" && source !== "stored" && !skipped.includes(name);
  }) : undefined;
  const restart = !!hash && saved?.hash === hash && saved.restartRequired;
  const invalidated = hash && !confirmed && !saving;
  const block = locked ? "activity.actionPending" : !connected ? "activity.actionDisconnected" : !ready ? "config.fileUnavailable"
    : hash ? "share.alreadyApplied" : needsConfirmation ? "share.confirmRoutingNeeded"
    : refusal?.removal || !plan?.canApply || plan.limit ? "share.resolvePreview" : undefined;
  return { hash, ready, held, locked, plan, warningIdentity, needsConfirmation, confirmed, defaultConnection, defaultModel, defaultSource, next, restart, invalidated, block } as const;
}

export function transitionShare(state: ShareState, facts: ShareFacts, event: ShareEvent): ShareState {
  const view = projectShare(state, facts);
  function begin(next: ShareState, command: Omit<Extract<Request, { kind: "file" }>, "id"> | Omit<Extract<Request, { kind: "apply" }>, "id"> | Omit<Extract<Request, { kind: "key" }>, "id">): ShareState {
    const id = state.sequence + 1;
    return { ...next, sequence: id, error: undefined, request: { ...command, id } };
  }
  switch (event.type) {
    case "retire": return { ...state, request: undefined };
    case "toggle": return { ...(state.open ? reset(state) : state), open: !state.open };
    case "reset": return reset(state);
    case "omitRefused": return state.refusal?.removal ? { ...state, removed: [...state.removed, state.refusal.removal], ack: undefined, refusal: undefined } : state;
    case "ack": return { ...state, ack: event.checked ? view.warningIdentity : undefined };
    case "skip": return { ...state, skipped: [...state.skipped, event.name] };
    case "unskip": return { ...state, skipped: state.skipped.filter(name => name !== event.name) };
    case "pick": return !view.locked && view.ready && state.open ? begin(reset(state), { kind: "file" }) : state;
    case "apply": return !view.block && !view.held && view.plan ? begin({ ...state, refusal: undefined }, { kind: "apply", plan: view.plan }) : state;
    case "key": return !view.locked && view.next && event.present ? begin(state, { kind: "key", name: view.next }) : state;
    case "start": return state;
    case "export": return view.ready ? { ...state, omitted: [], error: undefined } : state;
    case "exportResult": return event.omitted ? { ...state, omitted: event.omitted } : { ...state, error: ["share.failed"] };
    case "fileResult": return state.request?.id === event.id && state.request.kind === "file"
      ? event.result.ok ? { ...state, request: undefined, file: { name: event.name, imported: event.result.settings } }
        : { ...state, request: undefined, error: importFailureMessage(event.result.error) } : state;
    case "applyResult": {
      if (state.request?.id !== event.id || state.request.kind !== "apply") return state;
      const candidate = state.request.plan;
      const next = { ...state, request: undefined };
      const result = event.result;
      if (!result) return { ...next, receipt: { hash: candidate.hash, wrote: false } };
      if (result.kind === "admitted") return { ...next, receipt: { hash: result.hash, wrote: true } };
      if (result.kind !== "refused" || !result.error) return { ...next, error: ["share.failed"] };
      const failure = result.error;
      const details = failure.kind === "owner" && failure.details && typeof failure.details === "object" ? failure.details as Record<string, unknown> : undefined;
      const index = details?.change_index;
      const at = details?.written === false && typeof index === "number" && Number.isSafeInteger(index) && index >= 0 ? index : undefined;
      const removal = at === undefined ? undefined : candidate.operations[at]?.scope;
      return { ...next, refusal: { removal, diagnostic: typeof details?.field === "string" ? details.field : removal?.label, error: failure } };
    }
    case "keyResult": return state.request?.id === event.id && state.request.kind === "key"
      ? { ...state, request: undefined, error: event.stored ? undefined : ["share.failed"] } : state;
    case "failed": return state.request?.id === event.id ? { ...state, request: undefined, error: ["share.failed"] } : state;
  }
}

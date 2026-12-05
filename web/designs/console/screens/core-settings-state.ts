import { coreWorkKey } from "../../../data/src/store";
import type { Outcome, WorkItem } from "../../../data/src";

export type Snapshot = { instance: string; rows: readonly WorkItem[]; complete: boolean };
const workStamp = (snapshot: Snapshot) => JSON.stringify([snapshot.instance, snapshot.complete, snapshot.rows.map(coreWorkKey).sort()]);
type Command = { action: "start" | "exit" } | { action: "restart" | "stop"; instance?: string } | { action: "shutdown"; instance: string };
type Request = { id: number; command: Command };
export type CoreSettingsState = {
  sequence: number; confirmExit?: boolean; restartStamp?: string; request?: Request; shutdown?: Request;
  feedback?: { message: string } | { key: "core.notSent" | "launcher.exitNotSent" };
  refusal?: { instance: string; message: string };
};
export type CoreSettingsFacts = {
  instance?: string; managed: boolean; starting: boolean; desktop: boolean; canStart: boolean; canStop: boolean;
  current?: Snapshot; error?: string;
};
export type CoreSettingsIntent = { type: "start" | "stop" | "restart" | "confirmRestart" | "cancelRestart" | "askExit" | "cancelExit" | "exit" };
export type CoreSettingsEvent = CoreSettingsIntent | { type: "sent"; request: Request; sent: boolean }
  | { type: "shutdownResult"; request: Request; result: Outcome<true> };

export function coreWorkState(facts: CoreSettingsFacts, state: CoreSettingsState) {
  const { current, error } = facts;
  const busy = !!state.shutdown;
  const available = !error && !!current && (current.complete || current.rows.length > 0);
  const changed = !!state.restartStamp && (!!error || !current || state.restartStamp !== workStamp(current));
  const pageBlock = busy ? "core.actionPending" : available ? undefined : error ? "core.restartWorkUnavailable" : !current ? "core.reading" : "core.partial";
  const confirmationBlock = changed ? "core.changed" : !facts.canStop || !facts.managed ? "core.restartOwnerChanged" : busy ? "core.actionPending" : undefined;
  return { busy, available, pageBlock, confirmationBlock } as const;
}

export function transitionCoreSettings(state: CoreSettingsState, facts: CoreSettingsFacts, event: CoreSettingsEvent): CoreSettingsState {
  const { busy, available, confirmationBlock } = coreWorkState(facts, state);
  const issue = (command: Command, patch: Partial<CoreSettingsState> = {}) => ({ ...state, ...patch, sequence: state.sequence + 1,
    [command.action === "shutdown" ? "shutdown" : "request"]: { id: state.sequence + 1, command } });
  switch (event.type) {
    case "start": return facts.canStart ? issue({ action: "start" }) : state;
    case "stop": return !busy && facts.canStop ? facts.managed || facts.starting ? issue({ action: "stop", instance: facts.instance }, { feedback: undefined })
      : facts.instance ? issue({ action: "shutdown", instance: facts.instance }, { feedback: undefined }) : state : state;
    case "restart": return !busy && facts.managed && available && facts.current ? facts.current.rows.length === 0 && facts.current.complete
      ? issue({ action: "restart", instance: facts.instance }, { feedback: undefined }) : { ...state, restartStamp: workStamp(facts.current) } : state;
    case "confirmRestart": return state.restartStamp && !confirmationBlock ? issue({ action: "restart", instance: facts.instance }, { restartStamp: undefined, feedback: undefined }) : state;
    case "cancelRestart": return { ...state, restartStamp: undefined };
    case "askExit": return facts.desktop ? { ...state, confirmExit: true } : state;
    case "cancelExit": return { ...state, confirmExit: false };
    case "exit": return facts.desktop && state.confirmExit ? issue({ action: "exit" }, { confirmExit: false }) : state;
    case "sent": {
      if (state.request?.id !== event.request.id) return state;
      return { ...state, request: undefined, feedback: event.sent ? event.request.command.action === "exit" ? undefined : state.feedback
        : { key: event.request.command.action === "exit" ? "launcher.exitNotSent" : "core.notSent" } };
    }
    case "shutdownResult": {
      if (state.shutdown?.id !== event.request.id || event.request.command.action !== "shutdown") return state;
      const next = { ...state, shutdown: undefined };
      const { instance } = event.request.command;
      if (event.result.ok || facts.instance !== instance) return next;
      const { error } = event.result;
      if (error.kind === "owner" && error.code === "invalid_state" && error.message === "shutdown is only available for serve owners")
        return { ...next, refusal: { instance, message: `invalid_state: ${error.message}` } };
      return { ...next, feedback: { message: error.message } };
    }
  }
}

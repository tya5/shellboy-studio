import { coreWorkKey } from "../../../data/src/store";
import type { OwnerScope } from "../../../ui-core/src/owner-connection";
import type { Outcome, WorkItem } from "../../../data/src";
import { LOST_CONNECTION } from "../system/connection-status";

export type Snapshot = { instance: string; rows: readonly WorkItem[]; complete: boolean };
const workStamp = (snapshot: Snapshot) => JSON.stringify([snapshot.instance, snapshot.complete, snapshot.rows.map(coreWorkKey).sort()]);
type Command = { action: "start" } | { action: "restart" | "stop"; instance?: string } | { action: "shutdown"; instance: string };
type Request = { id: number; command: Command; owner: OwnerScope };
export type CoreSettingsState = {
  sequence: number; confirmExit?: boolean; restartStamp?: string; request?: Request; shutdown?: Request;
  feedback?: { message: string; owner: OwnerScope } | { key: "core.notSent" };
  refusal?: { owner: OwnerScope; message: string };
};
export type CoreSettingsFacts = {
  owner: OwnerScope; instance?: string; managed: boolean; starting: boolean; desktop: boolean; canStart: boolean; canStop: boolean;
  /** The work list shown, and whether it is the connected instance's own answer in this connection (Studio issue 674). */
  current?: Snapshot; proof: boolean; error?: string;
};
export type CoreSettingsIntent = { type: "start" | "stop" | "restart" | "confirmRestart" | "cancelRestart" | "askExit" | "cancelExit" | "exit" };
export type CoreSettingsEvent = CoreSettingsIntent | { type: "sent"; request: Request; sent: boolean }
  | { type: "shutdownResult"; request: Request; result: Outcome<true> };

export function coreWorkState(facts: CoreSettingsFacts, state: CoreSettingsState) {
  const { current, proof, error } = facts;
  const busy = state.shutdown?.owner === facts.owner;
  const refused = state.refusal?.owner === facts.owner ? state.refusal : undefined;
  // `covered` is about what the list shows; Restart also needs `proof`, so a kept list never sends it.
  const covered = !error && !!current && (current.complete || current.rows.length > 0);
  const unproved = error ? "core.restartWorkUnavailable" : !proof ? "reading" : undefined;
  const pageBlock = busy ? "core.actionPending" : unproved ?? (covered ? undefined : "core.partial");
  // The open sheet stays over a loss; the walk after the return decides whether the person's answer still holds.
  const confirmationBlock = !facts.instance ? LOST_CONNECTION : unproved
    ?? (!current || state.restartStamp !== workStamp(current) ? "core.changed" : !facts.canStop || !facts.managed ? "core.restartOwnerChanged" : busy ? "core.actionPending" : undefined);
  return { busy, refused, covered, pageBlock, confirmationBlock } as const;
}

export function transitionCoreSettings(previous: CoreSettingsState, facts: CoreSettingsFacts, event: CoreSettingsEvent): CoreSettingsState {
  const { busy, refused, pageBlock, confirmationBlock } = coreWorkState(facts, previous);
  const state = { ...previous, shutdown: busy ? previous.shutdown : undefined, refusal: refused };
  const issue = (command: Command, patch: Partial<CoreSettingsState> = {}) => ({ ...state, ...patch, sequence: state.sequence + 1,
    [command.action === "shutdown" ? "shutdown" : "request"]: { id: state.sequence + 1, command, owner: facts.owner } });
  switch (event.type) {
    case "start": return facts.canStart ? issue({ action: "start" }) : state;
    case "stop": return !busy && facts.canStop && !refused ? facts.managed || facts.starting ? issue({ action: "stop", instance: facts.instance }, { feedback: undefined })
      : facts.instance ? issue({ action: "shutdown", instance: facts.instance }, { feedback: undefined }) : state : state;
    case "restart": return facts.managed && !pageBlock && facts.current ? facts.current.rows.length === 0 && facts.current.complete
      ? issue({ action: "restart", instance: facts.instance }, { feedback: undefined }) : { ...state, restartStamp: workStamp(facts.current) } : state;
    case "confirmRestart": return state.restartStamp && !confirmationBlock ? issue({ action: "restart", instance: facts.instance }, { restartStamp: undefined, feedback: undefined }) : state;
    case "cancelRestart": return { ...state, restartStamp: undefined };
    case "askExit": return facts.desktop ? { ...state, confirmExit: true } : state;
    case "cancelExit": return { ...state, confirmExit: false };
    // Quit itself runs through the App's shared Quit state (#528); this only closes the confirmation.
    case "exit": return facts.desktop && state.confirmExit ? { ...state, confirmExit: false } : state;
    case "sent": {
      if (state.request?.id !== event.request.id) return state;
      return { ...state, request: undefined, feedback: event.sent ? state.feedback : { key: "core.notSent" } };
    }
    case "shutdownResult": {
      if (state.shutdown !== event.request || event.request.command.action !== "shutdown") return state;
      const next = { ...state, shutdown: undefined };
      if (event.result.ok) return next;
      const { error } = event.result;
      if (error.kind === "owner" && error.code === "invalid_state" && error.message === "shutdown is only available for serve owners")
        return { ...next, refusal: { owner: facts.owner, message: `invalid_state: ${error.message}` } };
      return { ...next, feedback: { owner: facts.owner, message: error.message } };
    }
  }
}

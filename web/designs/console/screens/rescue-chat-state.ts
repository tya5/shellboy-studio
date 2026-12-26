import type { OpError } from "../../../data/src";
import type { CallReply, RescueRequest, RescueState } from "../../../data/src";

export type RescueIntent = "open" | "close" | "dismiss";
type Request = { command: RescueRequest };
export type RescueChatState = {
  pending?: Request;
  feedback?: { command: RescueRequest; error: OpError };
  dismissed?: string;
};
type Event = { type: "frame"; rescue: RescueState | null }
  | { type: "intent"; rescue: RescueState; intent: RescueIntent }
  | { type: "result"; rescue: RescueState | null; request: Request; reply: CallReply };

function eligible(command: RescueRequest, rescue: RescueState | null) {
  if (!rescue || rescue.closing) return false;
  return command.action === "open" ? !rescue.starting && !rescue.session : command.session === rescue.session;
}

export function transitionRescueChat(state: RescueChatState, event: Event): RescueChatState {
  switch (event.type) {
    case "frame": {
      const pending = state.pending && eligible(state.pending.command, event.rescue) ? state.pending : undefined;
      const feedback = state.feedback && eligible(state.feedback.command, event.rescue) ? state.feedback : undefined;
      const dismissed = event.rescue?.problem ? state.dismissed : undefined;
      if (pending === state.pending && feedback === state.feedback && dismissed === state.dismissed) return state;
      return { ...(pending && { pending }), ...(feedback && { feedback }), ...(dismissed && { dismissed }) };
    }
    case "intent": {
      if (event.intent === "dismiss") return event.rescue.problem ? { ...state, dismissed: event.rescue.problem } : state;
      const command: RescueRequest | undefined = event.intent === "open" ? { action: "open" }
        : event.rescue.session ? { action: "close", session: event.rescue.session } : undefined;
      if (!command || !eligible(command, event.rescue) || state.pending) return state;
      return { ...(state.dismissed && { dismissed: state.dismissed }), pending: { command } };
    }
    case "result": {
      if (state.pending !== event.request) return state;
      const { command } = event.request;
      return { ...(state.dismissed && { dismissed: state.dismissed }),
        ...(!event.reply.ok && eligible(command, event.rescue) && { feedback: { command, error: event.reply.error } }) };
    }
  }
}

export function rescueChatOpen(rescue: RescueState) {
  return rescue.starting || !!rescue.session;
}

export function rescuePlacement(startupVisible: boolean, rescue: RescueState | null) {
  if (startupVisible || rescue && !rescue.closing && rescueChatOpen(rescue)) return "startup";
  return rescue && (rescue.closing || rescue.problem) ? "shell" : undefined;
}

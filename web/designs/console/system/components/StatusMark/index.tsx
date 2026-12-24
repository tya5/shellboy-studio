import type { ShellStatusKey, StatusKey } from "../../../../../ui-core/src";
import type { Translate } from "../../../../../ui-core/src/i18n";
import type { EnrolledState } from "../../../../../ui-core/src/owner-switch";
import { Icon, type IconRole } from "../Icon";

type FeedbackStatus = "completed" | "recovery" | "waiting";
const MARK: Record<StatusKey | ShellStatusKey | FeedbackStatus, [string, IconRole | undefined]> = {
  running: ["run", "status.running"], awaiting: ["wait", "status.awaiting"], error: ["bad", "status.error"],
  waiting: ["hold", "status.waiting"], idle: ["idle", "status.idle"],
  recovery: ["bad", undefined], completed: ["ok", "status.complete"], failed: ["fail", "status.failed"], stopped: ["halt", undefined],
};

type Props = { label: string; word?: boolean; idleWord?: boolean; /** ID of the visible word, for a control that names this status as its blocker. */ wordId?: string; /** ID of a mark without a word, for the same use. */ markId?: string | undefined } & ({ status: StatusKey; shell?: false; feedback?: false } | { status: ShellStatusKey; shell: true; feedback?: false } | { status: FeedbackStatus; feedback: true; shell?: false });

/** Shape and colour both carry the state. Without `word` the label is for screen readers only. */
export function StatusMark({ status, label, word = true, idleWord = false, wordId, markId }: Props) {
  const [tone, role] = MARK[status];
  const arc = status === "running";
  const showWord = word && (status !== "idle" || idleWord);
  return (
    <span class={`st ${tone}`} {...(showWord ? {} : { id: markId, role: "img", "aria-label": label, title: label })} data-status={status}>
      <span class="mark status-shape" data-running-arc={arc || undefined}>
        {role ? <Icon role={role} size="small" /> : <span class="dot" />}
      </span>
      {showWord ? <span id={wordId} data-icon-label="">{label}</span> : null}
    </span>
  );
}

/** An owner's state in the fixed slot of its own heading (Studio issue 608). */
export type OwnerStateView = { status: "unavailable" | "sign_in_needed"; label: string; /** For the actions it blocks (`blockedBy`). */ id?: string | undefined };

/** The words of the status vocabulary for an owner state; `null` keeps the slot empty. */
export function ownerStateView(state: EnrolledState, t: Translate, id?: string): OwnerStateView | null {
  return state ? { status: state, label: t(state === "sign_in_needed" ? "owners.signIn" : "owners.unavailable"), id } : null;
}

/**
 * The slot is always there, empty while nothing is known to be wrong, so the heading's name never moves when the state
 * changes. Unreachable is the status bar's lost-connection mark, sign-in the needs-action mark; the word is the mark's
 * name and tooltip, never written beside it.
 */
export function OwnerStateMark({ state }: { state: OwnerStateView | null }) {
  return <span class="owner-state" data-owner-state={state?.status ?? ""}>
    {state ? state.status === "sign_in_needed" ? <StatusMark status="awaiting" word={false} label={state.label} markId={state.id} />
      : <StatusMark feedback status="recovery" word={false} label={state.label} markId={state.id} /> : null}
  </span>;
}

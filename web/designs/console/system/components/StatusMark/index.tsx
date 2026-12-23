import type { ShellStatusKey, StatusKey } from "../../../../../ui-core/src";
import { Icon, type IconRole } from "../Icon";

type FeedbackStatus = "completed" | "recovery" | "waiting";
const MARK: Record<StatusKey | ShellStatusKey | FeedbackStatus, [string, IconRole | undefined]> = {
  running: ["run", "status.running"], awaiting: ["wait", "status.awaiting"], error: ["bad", "status.error"],
  waiting: ["hold", "status.waiting"], idle: ["idle", "status.idle"],
  recovery: ["bad", undefined], completed: ["ok", "status.complete"], failed: ["fail", "status.failed"], stopped: ["halt", undefined],
};

type Props = { label: string; word?: boolean; idleWord?: boolean; /** ID of the visible word, for a control that names this status as its blocker. */ wordId?: string } & ({ status: StatusKey; shell?: false; feedback?: false } | { status: ShellStatusKey; shell: true; feedback?: false } | { status: FeedbackStatus; feedback: true; shell?: false });

/** Shape and colour both carry the state. Without `word` the label is for screen readers only. */
export function StatusMark({ status, label, word = true, idleWord = false, wordId }: Props) {
  const [tone, role] = MARK[status];
  const arc = status === "running";
  const showWord = word && (status !== "idle" || idleWord);
  return (
    <span class={`st ${tone}`} {...(showWord ? {} : { role: "img", "aria-label": label, title: label })} data-status={status}>
      <span class="mark status-shape" data-running-arc={arc || undefined}>
        {role ? <Icon role={role} size="small" /> : <span class="dot" />}
      </span>
      {showWord ? <span id={wordId} data-icon-label="">{label}</span> : null}
    </span>
  );
}

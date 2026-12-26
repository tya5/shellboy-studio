import { Button } from "../Button";
import { HELD, type ControlState } from "../../connection-status";

/** An effort segment stays focusable and keeps its footprint when blocked. Inside an open picker a block folds its
 * reason into the name; on a page the segment takes its row's `state` (its own save runs). `framed` keeps each
 * segment's own border. */
export function PickerChoice({ label, pressed, blocked = false, reason, state, framed, onClick }: {
  label: string; pressed: boolean; blocked?: boolean; reason?: string | undefined; state?: ControlState | undefined; framed?: boolean; onClick(): void;
}) {
  return <Button variant="outline" reasonSlot={framed} state={blocked ? HELD : state} aria-pressed={pressed}
    aria-label={blocked && reason ? `${label}: ${reason}` : undefined} onClick={onClick}>{label}</Button>;
}

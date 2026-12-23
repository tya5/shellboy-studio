import { Button } from "../Button";

/** An effort segment stays focusable and keeps its footprint when blocked. `framed` keeps each segment's own border. */
export function PickerChoice({ label, pressed, blocked, reason, framed, onClick }: {
  label: string; pressed: boolean; blocked: boolean; reason: string | undefined; framed?: boolean; onClick(): void;
}) {
  return <Button reasonSlot={framed} aria-disabled={blocked || undefined} aria-pressed={pressed}
    aria-label={blocked && reason ? `${label}: ${reason}` : undefined} onClick={blocked ? undefined : onClick}>{label}</Button>;
}

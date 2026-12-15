import { Button } from "../Button";

/** A picker item stays focusable and keeps its footprint when blocked. */
export function PickerChoice({ label, pressed, blocked, reason, ghost, framed, onClick }: {
  label: string; pressed: boolean; blocked: boolean; reason: string | undefined; ghost?: boolean; framed?: boolean; onClick(): void;
}) {
  return <Button variant={ghost ? "ghost" : "outline"} reasonSlot={framed} aria-disabled={blocked || undefined} aria-pressed={pressed}
    aria-label={blocked && reason ? `${label}: ${reason}` : undefined} onClick={blocked ? undefined : onClick}>{label}</Button>;
}

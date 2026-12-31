/** A browser Alt press, not the AltGraph press Happy DOM aliases it to. */
export function altChord(init: KeyboardEventInit) {
  const event = new KeyboardEvent("keydown", { ...init, altKey: true });
  const native = event.getModifierState.bind(event);
  event.getModifierState = key => key === "AltGraph" ? false : native(key);
  return event;
}

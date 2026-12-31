// Happy DOM aliases AltGraph to Alt. Native KeyboardEvent keeps these separate.
if (typeof KeyboardEvent !== "undefined") {
  const getModifierState = KeyboardEvent.prototype.getModifierState;
  KeyboardEvent.prototype.getModifierState = function (key: string) {
    return key === "AltGraph" ? this.key === "AltGraph" : getModifierState.call(this, key);
  };
}

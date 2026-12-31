// Mounted browser tests use an English browser unless the case supplies a locale.
if (typeof document !== "undefined") {
  Object.defineProperty(navigator, "language", { configurable: true, value: "en-US" });
}

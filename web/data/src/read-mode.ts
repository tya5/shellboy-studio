export type Mode = { attachment: "active" | "cooled" | "retired"; readiness: "ready" | "unavailable" | "denied" };
export type ModeEvent = "bind" | "bind-offline" | "cool" | "warm" | "lost" | "ready" | "retire" | "deny";

export function stepMode(mode: Mode, event: ModeEvent): Mode {
  switch (event) {
    case "bind": return { attachment: "active", readiness: "ready" };
    case "bind-offline": return { attachment: "active", readiness: "unavailable" };
    case "cool": return mode.attachment === "active" ? { ...mode, attachment: "cooled" } : mode;
    case "warm": return mode.attachment === "cooled" ? { ...mode, attachment: "active" } : mode;
    case "lost": return mode.attachment !== "retired" ? { ...mode, readiness: "unavailable" } : mode;
    case "ready": return mode.attachment !== "retired" ? { ...mode, readiness: "ready" } : mode;
    case "deny": return { attachment: "retired", readiness: "denied" };
    case "retire": return { attachment: "retired", readiness: "ready" };
  }
}

export function canStart(mode: Mode): boolean { return mode.attachment === "active" && mode.readiness === "ready"; }

import { createContext } from "preact";

/**
 * The ID of the status bar's connection status, for a system control whose action is blocked only because
 * the connection is lost (Studio issue 603). The App provides it; the control names it with `blockedBy` and keeps its box.
 */
export const ConnectionStatus = createContext<string | undefined>(undefined);

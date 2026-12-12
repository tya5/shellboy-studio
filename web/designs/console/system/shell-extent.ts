import { createContext } from "preact";
import { useCallback, useContext, useRef } from "preact/hooks";

// Leading chrome is measured to its far edge; stacked blocks contribute their own box.
export type ShellExtent = "leading" | "block";
export const ShellExtentContext = createContext<((element: HTMLElement, kind: ShellExtent, present: boolean) => void) | undefined>(undefined);

export function useShellExtent<T extends HTMLElement>(kind: ShellExtent, enabled = true) {
  const register = useContext(ShellExtentContext);
  const node = useRef<T | null>(null);
  return useCallback((next: T | null) => {
    if (node.current && register && enabled) register(node.current, kind, false);
    node.current = next;
    if (next && register && enabled) register(next, kind, true);
  }, [register, kind, enabled]);
}

import { createContext } from "preact";
import type { ThreadContext } from "../../../data/src";

export const OwnerThreadSelection = createContext<{
  active: boolean;
  threadContext(id: string): ThreadContext;
  open(thread: ThreadContext): void;
} | undefined>(undefined);

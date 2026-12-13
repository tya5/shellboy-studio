import type { ReadonlySignal } from "@preact/signals";
import { createContext } from "preact";

export const SectionLanguage = createContext<ReadonlySignal<string> | undefined>(undefined);

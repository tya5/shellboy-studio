import { createContext, type ComponentChildren } from "preact";
import { useState } from "preact/hooks";

type ListLocation = { id: string; group?: object };
export const SectionPage = createContext<{ active?: ListLocation; open(location?: ListLocation): void; retire(location: ListLocation): void } | undefined>(undefined);

export function SectionPages({ children }: { children: ComponentChildren }) {
  const [active, open] = useState<ListLocation>();
  const retire = ({ id, group }: ListLocation) => open(current => current?.id === id && current.group === group ? undefined : current);
  return <SectionPage.Provider value={{ active, open, retire }}>{children}</SectionPage.Provider>;
}

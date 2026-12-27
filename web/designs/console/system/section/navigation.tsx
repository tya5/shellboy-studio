import { createContext, type ComponentChildren, type RefObject } from "preact";
import { useState } from "preact/hooks";
import type { Translate } from "../../../../ui-core/src/i18n";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";

export function PanelBack({ t, tabLabel, onBack, buttonRef }: { t: Translate; tabLabel: string; onBack: () => void; buttonRef: RefObject<HTMLButtonElement> }) {
  return <Button buttonRef={buttonRef} variant="ghost" aria-label={t("panel.backToTab", { tab: tabLabel })} data-panel-back onClick={onBack}><Icon role="panel.back" size="small" /><span data-icon-label="">{tabLabel}</span></Button>;
}

type ListLocation = { id: string; group?: object };
export const SectionPage = createContext<{ tabLabel: string; active?: ListLocation; open(location?: ListLocation): void; retire(location: ListLocation): void } | undefined>(undefined);

export function SectionPages({ children, tabLabel }: { children: ComponentChildren; tabLabel: string }) {
  const [active, open] = useState<ListLocation>();
  const retire = ({ id, group }: ListLocation) => open(current => current?.id === id && current.group === group ? undefined : current);
  return <SectionPage.Provider value={{ tabLabel, active, open, retire }}>{children}</SectionPage.Provider>;
}

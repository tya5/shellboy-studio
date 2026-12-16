import { createContext, type ComponentChildren } from "preact";
import { useCallback, useContext, useId, useLayoutEffect, useState } from "preact/hooks";
import { Notice } from "./index";

type Owner = { id: string; register: (id: string, reason: string) => () => void };
const BlockedActionOwner = createContext<Owner | undefined>(undefined);

export function useBlockedActionNotice(controlId: string, reason: string | undefined) {
  const owner = useContext(BlockedActionOwner);
  const register = owner?.register;
  useLayoutEffect(() => {
    if (register && reason) return register(controlId, reason);
  }, [register, controlId, reason]);
  return reason ? owner?.id : undefined;
}

/** The provider adds no wrapper or enabled layout space. */
export function BlockedActionNotice({ children, inherit = false }: { children: ComponentChildren; inherit?: boolean }) {
  const id = useId();
  const [entries, setEntries] = useState<ReadonlyMap<string, string>>(() => new Map());
  const register = useCallback((control: string, reason: string) => {
    setEntries(prior => new Map(prior).set(control, reason));
    return () => setEntries(prior => {
      const next = new Map(prior);
      next.delete(control);
      return next;
    });
  }, []);
  if (inherit) return <>{children}</>;
  const reasons = [...new Set(entries.values())];
  return <BlockedActionOwner.Provider value={{ id, register }}>
    {children}
    {reasons.length > 0 && <div id={id} data-blocked-action-notice=""><Notice tone="wait" icon="status.waiting">
      {reasons.map(reason => <div key={reason}>{reason}</div>)}
    </Notice></div>}
  </BlockedActionOwner.Provider>;
}

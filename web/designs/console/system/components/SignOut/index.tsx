import { useState } from "preact/hooks";
import { Button } from "../Button";

export function SignOut({ onSignOut, label, retry, pendingReason }: { onSignOut(): Promise<boolean>; label: string; retry: string; pendingReason: string }) {
  const [state, setState] = useState<"ready" | "pending" | "refused">("ready");
  return <Button disabled={state === "pending"} reasonSlot disabledReason={pendingReason} onClick={async () => {
    setState("pending");
    if (!await onSignOut()) setState("refused");
  }}>{state === "refused" ? retry : label}</Button>;
}

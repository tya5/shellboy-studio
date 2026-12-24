import { useState } from "preact/hooks";
import { Button } from "../Button";

export function SignOut({ onSignOut, label, retry, pendingReason }: { onSignOut(): Promise<boolean>; label: string; retry: string; pendingReason: string }) {
  const [state, setState] = useState<"ready" | "pending" | "refused">("ready");
  // A refused sign-out was not applied, so sending it again is a Retry (Studio issue 624).
  return <Button variant={state === "refused" ? "retry" : "ghost"} busy={state === "pending" ? pendingReason : undefined} onClick={async () => {
    setState("pending");
    if (!await onSignOut()) setState("refused");
  }}>{state === "refused" ? retry : label}</Button>;
}

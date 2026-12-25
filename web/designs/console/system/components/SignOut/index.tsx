import { useState } from "preact/hooks";
import { Button } from "../Button";
import { running } from "../../connection-status";

export function SignOut({ onSignOut, label, retry, pendingReason }: { onSignOut(): Promise<boolean>; label: string; retry: string; pendingReason: string }) {
  const [state, setState] = useState<"ready" | "pending" | "refused">("ready");
  // A refused sign-out was not applied, so sending it again is a Retry (Studio issue 624).
  const run = async () => {
    setState("pending");
    if (!await onSignOut()) setState("refused");
  };
  return <div class="band">{state === "refused" ? <Button variant="retry" onClick={run}>{retry}</Button>
    : <Button variant="ghost" state={state === "pending" ? running(pendingReason) : undefined} onClick={run}>{label}</Button>}</div>;
}

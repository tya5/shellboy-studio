import { useState } from "preact/hooks";
import { Button } from "../Button";

export function SignOut({ onSignOut, label, retry }: { onSignOut(): Promise<boolean>; label: string; retry: string }) {
  const [state, setState] = useState<"ready" | "pending" | "refused">("ready");
  return <Button disabled={state === "pending"} onClick={async () => {
    setState("pending");
    if (!await onSignOut()) setState("refused");
  }}>{state === "refused" ? retry : label}</Button>;
}

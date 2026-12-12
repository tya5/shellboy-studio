import type { ComponentChildren } from "preact";
import { Button } from "../Button";

type Choice = { id: string; key?: string } & ({reason: string} | {selected: boolean; choose(): void; disabled?: boolean});

export function NamedFileChoices({label, status, choices}: {label: string; status?: ComponentChildren; choices: readonly Choice[]}) {
  return <div role="group" aria-label={label}>
    {status}
    {choices.map(choice => <div key={choice.key ?? `file:${choice.id}`}>
      {"reason" in choice ? <div role="status">{choice.id}: {choice.reason}</div> :
        <Button variant="ghost" aria-pressed={choice.selected} disabled={choice.disabled} onClick={choice.choose}>{choice.id}</Button>}
    </div>)}
  </div>;
}

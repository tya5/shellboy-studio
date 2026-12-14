import { CountValue, type CountFact } from "../StableValue";
import type { ComponentChildren } from "preact";

export function ListDivider(props: { readonly label: string; readonly count?: CountFact; locale?: string; readonly action?: ComponentChildren; readonly description?: string }) {
  return <div class="panel-list-divider-group">
    <div class="panel-list-divider-row"><h3 class="group-label panel-list-divider"><span>{props.label}</span><CountValue className="panel-list-divider-count" fact={props.count} locale={props.locale} /></h3>{props.action}</div>
    {props.description ? <p class="panel-list-divider-description">{props.description}</p> : null}
  </div>;
}

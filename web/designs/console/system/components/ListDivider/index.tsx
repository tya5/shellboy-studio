import { LoadingCount } from "../LoadingRows";
import { CountValue, type CountFact } from "../StableValue";
import type { ComponentChildren } from "preact";

export function ListDivider(props: { readonly label: string; readonly flush?: boolean; readonly count?: CountFact; /** The count is still being read. */ readonly counting?: boolean; locale?: string; readonly action?: ComponentChildren; readonly description?: string }) {
  return <div class="panel-list-divider-group">
    <div class="panel-list-divider-row"><h3 class="group-label panel-list-divider" data-flush={props.flush || undefined}><span>{props.label}</span>{props.counting ? <span class="panel-list-divider-count panel-list-divider-counting"><LoadingCount onRaised /></span> : <CountValue className="panel-list-divider-count" fact={props.count} locale={props.locale} />}</h3>{props.action}</div>
    {props.description ? <p class="panel-list-divider-description">{props.description}</p> : null}
  </div>;
}

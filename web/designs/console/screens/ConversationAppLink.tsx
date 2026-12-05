import { useEffect, useMemo } from "preact/hooks";
import type { ComponentChildren } from "preact";
import type { AppLaunchSpec } from "../../../data/src/app-catalogue";
import type { AppModel } from "../../../ui-core/src";
import { formatRoute } from "../../../ui-core/src/route";
import { parsePortableAppLink } from "../../../ui-core/src/app-launch-route";
import { launchQuery } from "./AppLaunch";

export function ConversationAppLink({ model, href, children }: { model: AppModel; href: string; children: ComponentChildren }) {
  const owner = model.data.owner.value;
  const t = model.t.value;
  const link = parsePortableAppLink(href);
  const folder = link?.folder;
  const demand = useMemo(() => folder ? model.apps.links.read(folder) : undefined, [model, folder]);
  useEffect(() => folder ? model.apps.links.retain(folder) : undefined, [model, folder]);
  const result = demand?.value;
  if (!link) return <span>{children} ({t("apps.linkInvalid")})</span>;
  if (!result) return <span>{children} ({t(owner.state === "connected" ? "apps.linkResolving" : "activity.actionDisconnected")})</span>;
  if (!result.ok) return <span>{children} ({result.error.message})</span>;
  const spec = result.value;
  const ignored = Object.keys(link.values).filter(key => !spec.params.some(param => param.name === key));
  const present = spec.params.filter(param => Object.hasOwn(link.values, param.name));
  const invalid = spec.params.some(param => (param.required && !Object.hasOwn(link.values, param.name)) ||
    (Object.hasOwn(link.values, param.name) && (!link.values[param.name] || (param.kind === "choice" && !param.choices.some(choice => choice.value === link.values[param.name])))));
  const route = { view: "apps" as const, appName: spec.name, appQuery: launchQuery(spec, link.values) };
  return <span>{invalid ? <>{children} ({t("apps.linkInvalid")})</> : <a href={formatRoute(route)} onClick={event => {
    event.preventDefault();
    if (model.apps.links.qualifies(link.folder, result)) model.navigate(route);
  }}>{children}{present.length ? ` (${present.map(param => `${param.label}: ${param.kind === "choice" ? param.choices.find(choice => choice.value === link.values[param.name])?.label : link.values[param.name]}`).join(" · ")})` : ""}</a>}
    {ignored.length ? <span class="muted"> ({t("apps.linkIgnored", { keys: ignored.join(", ") })})</span> : null}</span>;
}

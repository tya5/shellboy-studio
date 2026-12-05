import { useEffect, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Cancel, type Outcome } from "../../../data/src";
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
  const [state, setState] = useState<{ owner: typeof owner; folder: string; out: Outcome<AppLaunchSpec> }>();
  useEffect(() => {
    if (!folder || owner.state !== "connected") return;
    const cancel = new Cancel();
    let retired = false;
    void model.ops.appsResolveLink(folder, { cancel }).then(out => {
      if (!retired && model.data.owner.peek() === owner) setState({ owner, folder, out });
    });
    return () => { retired = true; cancel.cancel(); };
  }, [model, owner, folder]);
  if (!link) return <span>{children} ({t("apps.linkInvalid")})</span>;
  if (!state || state.owner !== owner || state.folder !== folder) {
    return <span>{children} ({t(owner.state === "connected" ? "apps.linkResolving" : "activity.actionDisconnected")})</span>;
  }
  if (!state.out.ok) return <span>{children} ({state.out.error.message})</span>;
  const spec = state.out.value;
  const ignored = Object.keys(link.values).filter(key => !spec.params.some(param => param.name === key));
  const present = spec.params.filter(param => Object.hasOwn(link.values, param.name));
  const invalid = spec.params.some(param => (param.required && !Object.hasOwn(link.values, param.name)) ||
    (Object.hasOwn(link.values, param.name) && (!link.values[param.name] || (param.kind === "choice" && !param.choices.some(choice => choice.value === link.values[param.name])))));
  const route = { view: "apps" as const, appName: spec.name, appQuery: launchQuery(spec, link.values) };
  return <span>{invalid ? <>{children} ({t("apps.linkInvalid")})</> : <a href={formatRoute(route)} onClick={event => {
    event.preventDefault();
    if (model.data.owner.peek() === owner) model.navigate(route);
  }}>{children}{present.length ? ` (${present.map(param => `${param.label}: ${param.kind === "choice" ? param.choices.find(choice => choice.value === link.values[param.name])?.label : link.values[param.name]}`).join(" · ")})` : ""}</a>}
    {ignored.length ? <span class="muted"> ({t("apps.linkIgnored", { keys: ignored.join(", ") })})</span> : null}</span>;
}

import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Cancel } from "../../../data/src";
import type { AppModel } from "../../../ui-core/src";
import { parsePortableAppLink } from "../../../ui-core/src/app-launch-route";
import { Button } from "../system/components/Button";

type Resolution = Awaited<ReturnType<AppModel["apps"]["resolveLink"]>>;

export function ConversationAppLink({ model, href, children }: { model: AppModel; href: string; children: ComponentChildren }) {
  const owner = model.data.owner.value;
  const t = model.t.value;
  const link = parsePortableAppLink(href);
  const pending = useRef<Cancel>();
  const [publication, publish] = useState<{ href: string; owner: typeof owner; result: Resolution | "pending" }>();
  useEffect(() => () => { pending.current?.cancel(); pending.current = undefined; }, [model, href, owner]);
  if (!link) return <span>{children} ({t("apps.linkInvalid")})</span>;
  const result = publication?.href === href && publication.owner === owner ? publication.result : undefined;
  const launch = (name: string) => {
    if (model.data.owner.peek() === owner) model.navigate({ view: "apps", appName: name, appQuery: model.apps.linkQuery(link.values) });
  };
  const resolve = async () => {
    if (pending.current) return;
    const cancel = new Cancel();
    pending.current = cancel;
    publish({ href, owner, result: "pending" });
    const reply = await model.apps.resolveLink(link.folder, cancel);
    if (pending.current !== cancel) return;
    pending.current = undefined;
    if (reply.kind === "unique") launch(reply.name);
    publish({ href, owner, result: reply });
  };
  const values = Object.entries(link.values).map(([key, value]) => `${key}=${value}`);
  return <span><a href={href} onClick={event => { event.preventDefault(); void resolve(); }}>
    {children} ({[link.folder, ...values].join(" · ")})</a>
    {result === "pending" ? <span role="status"> {t("apps.linkResolving")}</span> : null}
    {result && result !== "pending" && result.kind !== "unique" && result.kind !== "retired" ? <span role="status"> {result.kind === "missing" ? t("apps.linkMissing") : result.kind === "duplicate" ? t("apps.linkDuplicate") : result.kind === "disconnected" ? t("activity.actionDisconnected") : result.message}</span> : null}
    {result && result !== "pending" && result.kind === "duplicate" ? result.candidates.map(candidate =>
      <Button key={candidate.name} variant="ghost" onClick={() => launch(candidate.name)}>{candidate.title} ({candidate.thread} / {candidate.name})</Button>) : null}</span>;
}

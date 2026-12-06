import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Cancel } from "../../../data/src";
import type { AppModel } from "../../../ui-core/src";
import { parsePortableAppLink } from "../../../ui-core/src/app-launch-route";
import { Button } from "../system/components/Button";

type Apps = AppModel["apps"];
type Resolution = Awaited<ReturnType<Apps["resolveLink"]>>;
type Result = Resolution | { kind: "pending" };

export function ConversationAppLink({ model, href, children }: { model: AppModel; href: string; children: ComponentChildren }) {
  const owner = model.data.owner.value;
  const thread = model.selectedId.value;
  const t = model.t.value;
  const link = parsePortableAppLink(href);
  const pending = useRef<Cancel>();
  const [publication, publish] = useState<{ href: string; thread: typeof thread; owner: typeof owner; result: Result }>();
  useLayoutEffect(() => () => { pending.current?.cancel(); pending.current = undefined; }, [model, href, owner, thread]);
  if (!link) return <span>{children} ({t("apps.linkInvalid")})</span>;
  const result = publication?.href === href && publication.owner === owner && publication.thread === thread ? publication.result : undefined;
  const show = (result: Result) => publish({ href, owner, thread, result });
  const current = (cancel: Cancel) => pending.current === cancel && !cancel.cancelled && model.data.owner.peek() === owner && model.selectedId.peek() === thread;
  const launch = async (name: string, cancel: Cancel) => {
    const outcome = await model.apps.openResolvedLink(owner, name, link.values, cancel);
    if (!current(cancel)) return;
    if (outcome.kind === "accepted") model.navigate({ view: "apps", appName: outcome.tab.name, appQuery: outcome.tab.query });
    else if (outcome.kind === "refused") show({ kind: "failed", message: outcome.refusal.message });
    else show({ kind: "retired" });
  };
  const run = (work: (cancel: Cancel) => Promise<void>) => {
    if (pending.current) return;
    const cancel = new Cancel();
    pending.current = cancel;
    show({ kind: "pending" });
    void work(cancel).finally(() => { if (pending.current === cancel) pending.current = undefined; });
  };
  const resolve = () => run(async cancel => {
    const found = await model.apps.resolveLink(link.folder, cancel);
    if (!current(cancel)) return;
    if (found.kind === "unique") await launch(found.name, cancel);
    else show(found);
  });
  const values = Object.entries(link.values).map(([key, value]) => `${key}=${value}`);
  const feedback = result?.kind === "pending" ? t("apps.linkResolving") : result?.kind === "missing" ? t("apps.linkMissing")
    : result?.kind === "duplicate" ? t("apps.linkDuplicate") : result?.kind === "disconnected" ? t("activity.actionDisconnected")
    : result?.kind === "failed" ? result.message : undefined;
  return <span><Button variant="ghost" disabled={result?.kind === "pending"} disabledReason={t("apps.linkResolving")} onClick={resolve}>
    {children} ({[link.folder, ...values].join(" / ")})</Button>
    {feedback && <span role="status"> {feedback}</span>}
    {result?.kind === "duplicate" && result.candidates.map(candidate => <Button key={candidate.name} variant="ghost"
      onClick={() => { if (result.owner === model.data.owner.peek() && model.selectedId.peek() === thread) run(cancel => launch(candidate.name, cancel)); }}>
      {candidate.title} ({candidate.thread} / {candidate.name})</Button>)}</span>;
}

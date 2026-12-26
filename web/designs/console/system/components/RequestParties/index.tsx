import { formatRoute, type Translate } from "../../../../../ui-core/src";
import { Icon } from "../Icon";

export type RequestParty = { kind: "thread"; id: string; title?: string; link?: false } | { kind: "name"; name: string };

export function RequestParties({ from, to, t }: { from?: RequestParty; to?: RequestParty; t: Translate }) {
  const party = (value: RequestParty | undefined) => !value || value.kind === "thread" && !value.title ? t("inbox.titleUnavailable") : value.kind === "thread"
    ? value.link === false ? value.title : <a class="nav-link" href={formatRoute({ view: "conversation", threadId: value.id })}>{value.title}</a>
    : value.name === "human" ? t("inbox.recipientYou") : value.name;
  return <header class="request-parties">
    <span><span class="muted">{t("inbox.from")}</span> {party(from)}</span>
    <Icon role="request.direction" size="small" />
    <span><span class="muted">{t("inbox.to")}</span> {party(to)}</span>
  </header>;
}

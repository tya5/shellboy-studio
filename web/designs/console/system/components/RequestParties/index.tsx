import { formatRoute, type EnrolledRoute, type Translate } from "../../../../../ui-core/src";
import { Icon } from "../Icon";

export type RequestParty = { kind: "thread"; id: string; title?: string; destination?: { route: EnrolledRoute; open(route: EnrolledRoute): void } } | { kind: "name"; name: string };

export function RequestParties({ from, to, t }: { from?: RequestParty; to?: RequestParty; t: Translate }) {
  const party = (value: RequestParty | undefined) => !value || value.kind === "thread" && !value.title ? t("inbox.titleUnavailable") : value.kind === "thread"
    ? <a class="nav-link" href={formatRoute(value.destination?.route ?? { view: "conversation", threadId: value.id })} onClick={value.destination && (event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      value.destination!.open(value.destination!.route);
    })}>{value.title}</a>
    : value.name === "human" ? t("inbox.recipientYou") : value.name;
  return <header class="request-parties">
    <span><span class="muted">{t("inbox.from")}</span> {party(from)}</span>
    <Icon role="request.direction" size="small" />
    <span><span class="muted">{t("inbox.to")}</span> {party(to)}</span>
  </header>;
}

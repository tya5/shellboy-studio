import { CountBadge, countFact } from "./index";

const fact = countFact(17, false);

// @ts-expect-error A count fact is not an HTML attribute string.
const label = <span title={fact} />;
// @ts-expect-error Shared badge interfaces cannot receive preformatted strings.
const badge = <CountBadge count="17+" />;

void [label, badge, <CountBadge count={fact} />];

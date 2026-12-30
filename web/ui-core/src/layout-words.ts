import type { Translate } from "./i18n";
import type { LayoutRejection } from "./layout";

/** Why a layout file was refused. A refused entry is named by its path in the file. */
export function layoutRefusalWords(t: Translate, rejection: LayoutRejection): string {
  if (rejection.reason !== "entry") return t(`layout.reason.${rejection.reason}`);
  const { at, problem } = rejection;
  const words = t(`layout.problem.${problem.kind}`, problem.kind === "value"
    ? { values: problem.values.map(value => `"${value}"`).join(", ") }
    : problem);
  return at ? `${at}: ${words}` : words;
}

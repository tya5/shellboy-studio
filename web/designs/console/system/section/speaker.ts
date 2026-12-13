import { speakerDisplay, type Speaker } from "../../../../ui-core/src/conversation";
import type { Translate } from "../../../../ui-core/src/i18n";

export function renderSpeakerFacts(speaker: Speaker, title: Parameters<typeof speakerDisplay>[1], t: Translate) {
  return speakerDisplay(speaker, title, {
    you: t("convo.you"), shellboy: t("convo.shellboy"), cli: t("convo.cli"), model: t("convo.modelSender"),
    unknownModel: t("convo.unknownModelSender"), unknown: t("convo.unknownSender"),
    claimed: label => t("convo.senderClaimedLabel", { label }),
  });
}

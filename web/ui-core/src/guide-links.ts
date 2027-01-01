import type { Lang } from "./i18n";

/** Set by `web/release-versions.ts` when the screens are built. */
declare const __STUDIO_VERSION__: string;
declare const __CORE_VERSION__: string;

/** The sections of the user guide a screen opens: the heading's anchor in each language. */
export const GUIDE_SECTIONS = {
  whole: { en: "shellboy-studio-user-guide", ja: "日本語" },
  connectModel: { en: "connect-a-model", ja: "モデルの初期設定" },
  otherDevice: { en: "open-on-another-device", ja: "スマホなど別の端末で開く" },
  retainedData: { en: "studio-retained-data", ja: "studio-の保持データ" },
} as const satisfies Record<string, Record<Lang, string>>;

/** The user guide of the release this Studio is built as. The address is fixed at build time, so it is there from the first paint. */
export function userGuide(lang: Lang, section: keyof typeof GUIDE_SECTIONS = "whole"): string {
  return `https://github.com/tya5/shellboy-studio/blob/v${__STUDIO_VERSION__}/docs/guides/user-guide.md#${GUIDE_SECTIONS[section][lang]}`;
}

/** How to write Core's settings file, in the Core release this Studio is built with. */
export const CORE_SETTINGS_GUIDE = `https://github.com/tya5/shellboy/blob/v${__CORE_VERSION__}/docs/guides/configuration.md#first-setup-without-an-owner`;

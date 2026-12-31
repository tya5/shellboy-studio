import type { Lang } from "../ui-core/src/i18n";
import { savedLanguage } from "../ui-core/src/prefs";

export const PREF_KEY = "shellboy-studio.prefs";
export function browserLanguage(): Lang {
  return /^ja(?:-|$)/i.test(navigator.language) ? "ja" : "en";
}
export function entryLanguage(): Lang {
  try { return savedLanguage(localStorage.getItem(PREF_KEY)) ?? browserLanguage(); }
  catch { return browserLanguage(); }
}

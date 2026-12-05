import { settingSearch } from "./setting-search";
import { LANGS, type DesignContext } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { ButtonGroup } from "../system/components/ButtonGroup";

const APPEARANCE = {
  theme: { id: "appearance.theme", label: "settings.theme" },
  design: { id: "appearance.design", label: "settings.design" },
  language: { id: "appearance.language", label: "settings.language" },
} as const;

export function appearanceSearchRows(context: DesignContext) {
  const t = context.model.t.value;
  return [APPEARANCE.theme, ...(context.designs.length > 1 ? [APPEARANCE.design] : []), APPEARANCE.language].map(({ id, label }) => settingSearch(t, id, label));
}

/** Theme is available in full Settings only; design and language also appear in quick settings. */
export function AppearanceChoices({ context, showLanguage = true, showTheme = true, searchable }: { context: DesignContext; showLanguage?: boolean; showTheme?: boolean; searchable?: boolean }) {
  const { model, prefs, designs, setPrefs } = context;
  const t = model.t.value;
  const current = designs.find((d) => d.name === prefs.value.design);
  return (
    <>
      {showTheme ? <>
        <h4 class="card-subheading" data-setting-id={searchable ? APPEARANCE.theme.id : undefined}>{t(APPEARANCE.theme.label)}</h4>
        <ButtonGroup label={t(APPEARANCE.theme.label)}>
          {current?.themes.map((theme) => (
            <Button key={theme.name} aria-pressed={prefs.value.theme === theme.name} onClick={() => setPrefs({ theme: theme.name })}>
              {theme.name === "auto" ? t("settings.themeAuto") : theme.title}
            </Button>
          ))}
        </ButtonGroup>
      </> : null}
      {designs.length > 1 ? (
        <>
          <h4 class="card-subheading" data-setting-id={searchable ? APPEARANCE.design.id : undefined}>{t(APPEARANCE.design.label)}</h4>
          <ButtonGroup label={t(APPEARANCE.design.label)}>
            {designs.map((d) => (
              <Button key={d.name} aria-pressed={prefs.value.design === d.name} onClick={() => setPrefs({ design: d.name, theme: d.themes[0]!.name })}>
                {d.title}
              </Button>
            ))}
          </ButtonGroup>
        </>
      ) : null}
      {showLanguage ? <><h4 class="card-subheading" data-setting-id={searchable ? APPEARANCE.language.id : undefined}>{t(APPEARANCE.language.label)}</h4>
      <ButtonGroup label={t(APPEARANCE.language.label)}>
        {LANGS.map((lang) => (
          <Button key={lang} aria-pressed={prefs.value.lang === lang} onClick={() => setPrefs({ lang })}>
            {t(`lang.${lang}`)}
          </Button>
        ))}
      </ButtonGroup></> : null}
    </>
  );
}

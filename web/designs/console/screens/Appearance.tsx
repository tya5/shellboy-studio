import { useEffect } from "preact/hooks";
import { settingSearch } from "./setting-search";
import { LANGS, type DesignContext } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { Switch } from "../system/components/Switch";
import { SettingRow } from "../system/components/SettingRow";
import { ButtonGroup } from "../system/components/ButtonGroup";

const APPEARANCE = {
  theme: { id: "appearance.theme", label: "settings.theme" },
  design: { id: "appearance.design", label: "settings.design" },
  language: { id: "appearance.language", label: "settings.language" },
  externalImages: { id: "appearance.externalImages", label: "settings.externalImages" },
} as const;

export function appearanceSearchRows(context: DesignContext) {
  const t = context.model.t.value;
  return [APPEARANCE.theme, ...(context.designs.length > 1 ? [APPEARANCE.design] : []), APPEARANCE.language, APPEARANCE.externalImages].map(({ id, label }) => settingSearch(t, id, label));
}

/** Theme is available in full Settings only; design and language also appear in quick settings. */
export function AppearanceChoices({ context, showLanguage = true, showTheme = true, searchable }: { context: DesignContext; showLanguage?: boolean; showTheme?: boolean; searchable?: boolean }) {
  const { model, prefs, designs, setPrefs } = context;
  const t = model.t.value;
  const externalImages = prefs.value.externalImages !== false;
  const current = designs.find((d) => d.name === prefs.value.design);
  return (
    <>
      {showTheme ? <>
        <h4 class="card-subheading" data-setting-id={searchable ? APPEARANCE.theme.id : undefined}>{t(APPEARANCE.theme.label)}</h4>
        <ButtonGroup label={t(APPEARANCE.theme.label)}>
          {current?.themes.map((theme) => (
            <Button key={theme.name} aria-pressed={!prefs.value.customTheme && !context.customThemes?.previewId.value && prefs.value.theme === theme.name} onClick={() => { context.customThemes?.cancel(); setPrefs({ theme: theme.name, customTheme: undefined }); }}>
              {theme.name === "auto" ? t("settings.themeAuto") : theme.title}
            </Button>
          ))}
        </ButtonGroup>
        {context.customThemes && current?.name === "console" ? <ThemeFiles context={context} /> : null}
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
      {searchable ? <SettingRow settingId={APPEARANCE.externalImages.id} label={t("settings.externalImages")}
        description={<span id="appearance-image-description">{t("settings.externalImagesNote")}</span>}
        control={<Switch label={t("settings.externalImages")} describedBy="appearance-image-description"
          checked={externalImages} stateLabel={t(externalImages ? "instructions.on" : "instructions.off")}
          onChange={externalImages => setPrefs({ externalImages })} />} /> : null}
    </>
  );
}

function ThemeFiles({ context }: { context: DesignContext }) {
  const themes = context.customThemes!;
  const t = context.model.t.value;
  const files = themes.files.value;
  const preview = themes.previewId.value;
  const selected = context.prefs.value.customTheme;
  useEffect(() => { void themes.refresh(); return themes.cancel; }, [themes]);
  const reason = (code: string) => code.startsWith("contrast:")
    ? t("settings.themeContrast", { pair: code.slice("contrast:".length) })
    : t(code === "unavailable" ? "settings.themeUnavailable" : code === "missing" ? "settings.themeMissingFile" : code === "changed" ? "settings.themeChanged" : code === "header_fit" ? "settings.themeHeaderFit" : code === "read" ? "settings.themeRead" : code === "version" ? "settings.themeVersion" : code === "format" ? "settings.themeFormat" : "settings.themeToken");
  return <div role="group" aria-label={t("settings.themeFiles")}>
    <Button variant="ghost" onClick={() => void themes.refresh()}>{t("settings.themeReload")}</Button>
    {themes.rejection.value && !files.some(file => file.status === "invalid" && file.reason === themes.rejection.value) ? <div role="status">{reason(themes.rejection.value)}</div> : null}
    {themes.unavailable.value ? <div role="status">{t("settings.themeUnavailable")}</div> : null}
    {!themes.unavailable.value && selected && !files.some(file => file.id === selected) ? <div role="status">{t("settings.themeMissing", { name: selected })}</div> : null}
    {files.map(file => <div key={file.id}>
      {file.status === "ready" ? <Button variant="ghost" aria-pressed={(preview ?? selected) === file.id} disabled={themes.unavailable.value}
        onClick={() => themes.preview(file.id)}>{file.id}</Button> : <div role="status">{file.id}: {reason(file.reason)}</div>}
    </div>)}
    {preview ? <>
      {themes.verificationFailed.value ? <div role="status">{t("settings.themeVerificationFailed")}</div> : null}
      <Button variant="ghost" disabled={themes.unavailable.value || themes.verifying.value} onClick={() => void themes.select()}>{t("settings.themeUse")}</Button>
      <Button variant="ghost" onClick={() => themes.cancel()}>{t("settings.themeCancel")}</Button>
    </> : null}
  </div>;
}

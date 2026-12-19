import { useEffect } from "preact/hooks";
import { settingSearch } from "./setting-search";
import { LANGS, type DesignContext } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { Section } from "../system/section/Section";
import { NamedFileChoices } from "../system/components/NamedFileChoices";
import { ButtonGroup } from "../system/components/ButtonGroup";

const APPEARANCE = {
  layout: { id: "appearance.layout", label: "layout.reset" },
  theme: { id: "appearance.theme", label: "settings.theme" },
  design: { id: "appearance.design", label: "settings.design" },
  language: { id: "appearance.language", label: "settings.language" },
  externalImages: { id: "appearance.externalImages", label: "settings.externalImages" },
} as const;

export function appearanceSearchRows(context: DesignContext) {
  const t = context.model.t.value;
  return [APPEARANCE.theme, ...(context.designs.length > 1 ? [APPEARANCE.design] : []), APPEARANCE.language, APPEARANCE.layout, APPEARANCE.externalImages].map(({ id, label }) => settingSearch(t, id, label));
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
        <h3 class="card-subheading" data-setting-id={searchable ? APPEARANCE.theme.id : undefined}>{t(APPEARANCE.theme.label)}</h3>
        <ButtonGroup label={t(APPEARANCE.theme.label)}>
          {current?.themes.map((theme) => (
            <Button key={theme.name} aria-pressed={!context.customThemes?.appliedId.value && prefs.value.theme === theme.name} onClick={() => { if (context.customThemes) context.customThemes.selectBuiltin(theme.name); else setPrefs({ theme: theme.name, customTheme: undefined }); }}>
              {theme.name === "auto" ? t("settings.themeAuto") : theme.title}
            </Button>
          ))}
        </ButtonGroup>
        {context.customThemes && current?.name === "console" ? <ThemeFiles context={context} /> : null}
      </> : null}
      {designs.length > 1 ? (
        <>
          <h3 class="card-subheading" data-setting-id={searchable ? APPEARANCE.design.id : undefined}>{t(APPEARANCE.design.label)}</h3>
          <ButtonGroup label={t(APPEARANCE.design.label)}>
            {designs.map((d) => (
              <Button key={d.name} aria-pressed={prefs.value.design === d.name} onClick={() => setPrefs({ design: d.name, theme: d.themes[0]!.name })}>
                {d.title}
              </Button>
            ))}
          </ButtonGroup>
        </>
      ) : null}
      {showLanguage ? <><h3 class="card-subheading" data-setting-id={searchable ? APPEARANCE.language.id : undefined}>{t(APPEARANCE.language.label)}</h3>
      <ButtonGroup label={t(APPEARANCE.language.label)}>
        {LANGS.map((lang) => (
          <Button key={lang} aria-pressed={prefs.value.lang === lang} onClick={() => setPrefs({ lang })}>
            {t(`lang.${lang}`)}
          </Button>
        ))}
      </ButtonGroup></> : null}
      {searchable && <Section t={t} subject="appearance-layout" spec={{ title: t("layout.setting"), state: "ready", settingId: APPEARANCE.layout.id,
        headingAction: { kind: "action", label: t("layout.reset"), run: () => context.layoutFiles?.reset() }, rows: [],
      }} />}
      {searchable && context.layoutFiles ? <LayoutFileChoices context={context} /> : null}
      {searchable && <Section t={t} subject="appearance-images" spec={{ title: t("settings.externalImages"), state: "ready", rows: [{
        family: "property", id: "images", label: t("settings.externalImages"), settingId: APPEARANCE.externalImages.id,
        value: { kind: "boolean", on: externalImages },
        help: { id: "appearance-image-description", text: t("settings.externalImagesNote") },
        editor: { kind: "switch", label: t("settings.externalImages"), describedBy: "appearance-image-description", on: externalImages,
          change: externalImages => setPrefs({ externalImages }) },
      }] }} />}

    </>
  );
}

function ThemeFiles({ context }: { context: DesignContext }) {
  const themes = context.customThemes!;
  const t = context.model.t.value;
  const catalogue = themes.catalogue.value;
  const applied = themes.appliedId.value;
  const files = catalogue.status === "complete" ? catalogue.files : [];
  const appliedHasAction = files.some(file => file.id === applied && file.status === "ready");
  useEffect(() => { void themes.refresh(); return themes.closeCatalogue; }, [themes]);
  const reason = (code: string) => code.startsWith("contrast:")
    ? t("settings.themeContrast", { pair: code.slice("contrast:".length) })
    : t(code === "verification" ? "settings.themeVerificationFailed" : code === "missing" ? "settings.themeMissingFile" : code === "changed" ? "settings.themeChanged" : code === "rail_fit" ? "settings.themeRailFit" : code === "header_fit" ? "settings.themeHeaderFit" : code === "read" ? "settings.themeRead" : code === "version" ? "settings.themeVersion" : code === "format" ? "settings.themeFormat" : "settings.themeToken");
  return <NamedFileChoices label={t("settings.themeFiles")} status={<>
    <Button variant="ghost" disabled={catalogue.status === "loading"} onClick={() => void themes.refresh()}>{t("settings.themeReload")}</Button>
    {applied && !appliedHasAction ? <div role="status">{t("settings.themeApplied", { name: applied })}</div> : null}
    {themes.rejection.value ? <div role="status">{reason(themes.rejection.value)}</div> : null}
    {catalogue.status === "failed" ? <div role="status">{t("settings.themeUnavailable")}</div> : null}
  </>} choices={files.map(file => file.status === "ready"
    ? {id: file.id, selected: applied === file.id, disabled: themes.verifying.value, choose: () => void themes.select(file.id)}
    : {id: file.id, reason: reason(file.reason)})} />;
}

function LayoutFileChoices({context}: {context: DesignContext}) {
  const files = context.layoutFiles!;
  const t = context.model.t.value;
  const catalogue = files.catalogue.value;
  const selected = files.selected.value;
  const selectedHasAction = (catalogue || []).some(file => file.id === selected && file.revision !== null);
  useEffect(() => { void files.refresh(); return files.closeCatalogue; }, [files]);
  return <NamedFileChoices label={t("layout.files")} status={<>
    {selected && !selectedHasAction ? <div role="status">{t("layout.applied", {name: selected})}</div> : null}
    {catalogue === undefined ? <div role="status">{t("common.loading")}</div> : catalogue === false ? <div role="status">{t("layout.reason.read")}</div> : null}
  </>}
    choices={[
      {key: "builtin", id: t("layout.defaultChoice"), selected: selected === undefined, choose: files.reset},
      ...(catalogue || []).map(file => file.revision === null ? {id: file.id, reason: t("layout.reason.read")} :
        {id: file.id, selected: file.id === selected, disabled: files.busy.value, choose: () => void files.select(file.id, file.revision)}),
    ]} />;
}

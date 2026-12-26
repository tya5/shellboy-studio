import { useEffect } from "preact/hooks";
import { settingSearch } from "./setting-search";
import { catalogueFiles, LANGS, type DesignContext } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { Section } from "../system/section/Section";
import type { ListRowSpec } from "../system/section/spec";
import { subjectState } from "../../../ui-core/src/accepted-page";
import { ButtonGroup } from "../system/components/ButtonGroup";

const APPEARANCE = {
  layout: { id: "appearance.layout", label: "layout.setting" },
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
  const { model, prefs, designs, updatePrefs } = context;
  const t = model.t.value;
  const externalImages = prefs.value.externalImages !== false;
  const current = designs.find((d) => d.name === prefs.value.design);
  return (
    <>
      {showTheme ? <>
        <h3 class="card-subheading" data-setting-id={searchable ? APPEARANCE.theme.id : undefined}>{t(APPEARANCE.theme.label)}</h3>
        <ButtonGroup label={t(APPEARANCE.theme.label)}>
          {current?.themes.map((theme) => (
            <Button variant="outline" key={theme.name} aria-pressed={!context.customThemes?.appliedId.value && prefs.value.theme === theme.name} onClick={() => { if (context.customThemes) context.customThemes.selectBuiltin(theme.name); else updatePrefs(() => ({ theme: theme.name, customTheme: undefined })); }}>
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
              <Button variant="outline" key={d.name} aria-pressed={prefs.value.design === d.name} onClick={() => updatePrefs(() => ({ design: d.name, theme: d.themes[0]!.name }))}>
                {d.title}
              </Button>
            ))}
          </ButtonGroup>
        </>
      ) : null}
      {showLanguage ? <><h3 class="card-subheading" data-setting-id={searchable ? APPEARANCE.language.id : undefined}>{t(APPEARANCE.language.label)}</h3>
      <ButtonGroup label={t(APPEARANCE.language.label)}>
        {LANGS.map((lang) => (
          <Button variant="outline" key={lang} aria-pressed={prefs.value.lang === lang} onClick={() => updatePrefs(() => ({ lang }))}>
            {t(`lang.${lang}`)}
          </Button>
        ))}
      </ButtonGroup></> : null}
      {searchable && context.layoutFiles ? <LayoutFiles context={context} /> : null}
      {searchable && <Section t={t} subject="appearance-images" spec={{ title: t("settings.externalImages"), state: "ready", rows: [{
        family: "property", id: "images", label: t("settings.externalImages"), settingId: APPEARANCE.externalImages.id,
        value: { kind: "boolean", on: externalImages },
        help: { id: "appearance-image-description", text: t("settings.externalImagesNote") },
        editor: { kind: "switch", label: t("settings.externalImages"), describedBy: "appearance-image-description", on: externalImages,
          change: externalImages => updatePrefs(() => ({ externalImages })) },
      }] }} />}

    </>
  );
}

function ThemeFiles({ context }: { context: DesignContext }) {
  const themes = context.customThemes!;
  const t = context.model.t.value;
  const catalogue = themes.catalogue.value;
  const applied = themes.appliedId.value;
  const rejection = themes.rejection.value;
  const files = catalogueFiles(catalogue);
  useEffect(() => { void themes.refresh(); return themes.closeCatalogue; }, [themes]);
  const reason = (code: string) => code.startsWith("contrast:")
    ? t("settings.themeContrast", { pair: code.slice("contrast:".length) })
    : t(code === "verification" ? "settings.themeVerificationFailed" : code === "missing" ? "settings.themeMissingFile" : code === "changed" ? "settings.themeChanged" : code === "rail_fit" ? "settings.themeRailFit" : code === "header_fit" ? "settings.themeHeaderFit" : code === "read" ? "settings.themeRead" : code === "version" ? "settings.themeVersion" : code === "format" ? "settings.themeFormat" : "settings.themeToken");
  const rows = fileRows(files.map(file => file.status === "ready"
    ? { id: file.id, choose: () => void themes.select(file.id) }
    : { id: file.id, reason: reason(file.reason) }), applied, themes.verifying.value, rejection && { id: rejection.id, reason: reason(rejection.reason) });
  return <Section t={t} subject="appearance-theme-files" spec={{ title: t("settings.themeFiles"),
    // After a failed re-read the last listed files (and the chosen or refused file) are retained facts.
    state: subjectState({ loaded: catalogue.status === "complete" || catalogue.status === "failed" && rows.length > 0, firstLoading: catalogue.status === "loading",
      error: catalogue.status === "failed" ? catalogue : undefined, emptyAllowed: rows.length === 0, readiness: "ready" }),
    headingAction: { kind: "icon", icon: "action.refresh", label: t("settings.themeReload"), run: () => void themes.refresh() }, rows }} />;
}

function LayoutFiles({ context }: { context: DesignContext }) {
  const files = context.layoutFiles!;
  const t = context.model.t.value;
  const catalogue = files.catalogue.value;
  const selected = files.selected.value;
  useEffect(() => { void files.refresh(); return files.closeCatalogue; }, [files]);
  const builtin: ListRowSpec = { family: "list", id: "builtin", title: t("layout.defaultChoice"), mark: { kind: "icon", icon: "settings.appearance" },
    selected: selected === undefined, target: { kind: "choose", choose: files.reset } };
  const rows = fileRows(catalogueFiles(catalogue).map(file => file.revision === null ? { id: file.id, reason: t("layout.reason.read") }
    : { id: file.id, choose: () => void files.select(file.id, file.revision) }), selected, files.busy.value);
  return <Section t={t} subject="appearance-layout" spec={{ title: t("layout.setting"), settingId: APPEARANCE.layout.id,
    // The built-in default row is always known, so a failed scan keeps it as retained facts.
    state: subjectState({ loaded: catalogue.status !== "loading", firstLoading: catalogue.status === "loading",
      error: catalogue.status === "failed" ? catalogue : undefined, readiness: "ready" }), rows: [builtin, ...rows] }} />;
}

type FileEntry = { id: string; choose: () => void; reason?: never } | { id: string; reason: string; choose?: never } | { id: string; choose?: never; reason?: never };

/**
 * One single-choice row per named file. A selectable file is a `choose` row; a file with a reason (an invalid catalogue entry,
 * or the owner's refusal of the last selection) shows it as the row's error line. The confirmed file is the selected row. A
 * confirmed or refused file the catalogue does not list (deleted since) keeps its row, without a choice. When the catalogue
 * read fails, these known rows (and Layout's built-in default) stay under the Section's `stale` state.
 */
function fileRows(entries: readonly FileEntry[], chosen: string | undefined, busy: boolean, rejected?: { id: string; reason: string }): ListRowSpec[] {
  const listed = new Set(entries.map(entry => entry.id));
  const absent = [...new Set([chosen, rejected?.id])].filter((id): id is string => id !== undefined && !listed.has(id));
  return [...entries, ...absent.map((id): FileEntry => ({ id }))].map((entry): ListRowSpec => {
    const reason = entry.reason ?? (rejected?.id === entry.id ? rejected.reason : undefined);
    return { family: "list", id: `file:${entry.id}`, title: entry.id, mark: { kind: "icon", icon: reason === undefined ? "artifact.text" : "status.failed" },
      selected: entry.id === chosen, target: entry.choose ? { kind: "choose", choose: entry.choose, disabled: busy } : { kind: "none" },
      feedback: reason === undefined ? undefined : { kind: "error", message: reason } };
  });
}

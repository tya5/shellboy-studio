//! Read only bounded theme data from the selected Studio data directory.
use crate::{
    artifact_content::open_regular,
    owner::Owner,
    server::{AppState, authorized},
};
use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::LazyLock,
};

// Enough for a full token set; cap directory traversal and each catalogue's input at 1 MiB.
const MAX_FILE: u64 = 16 * 1024;
// Budget directory traversal even when entries are not theme files.
const MAX_ENTRIES: usize = 64;
const TOKEN_SOURCE: &str = include_str!("../web/designs/console/system/theme-schema.json");
static TOKENS: LazyLock<Value> =
    LazyLock::new(|| serde_json::from_str(TOKEN_SOURCE).expect("shipped token schema"));
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum ThemeBase {
    #[default]
    Console,
    Light,
    Terminal,
}

impl ThemeBase {
    fn defaults(self) -> &'static Value {
        &TOKENS["bases"][match self {
            Self::Console => "console",
            Self::Light => "light",
            Self::Terminal => "terminal",
        }]
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ThemeFile {
    version: u64,
    #[serde(default)]
    base: ThemeBase,
    tokens: BTreeMap<String, Value>,
}

struct ValidatedTheme {
    revision: String,
    base: ThemeBase,
    tokens: BTreeMap<String, String>,
}

#[derive(Debug, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum CatalogueEntry {
    Ready { revision: String },
    Invalid { reason: String },
}

fn slug(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 32
        && name.as_bytes()[0].is_ascii_alphanumeric()
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn hex_value(hex: &str, digits: usize) -> bool {
    hex.len() == digits + 1
        && hex.starts_with('#')
        && hex.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
}

fn luminance(hex: &str) -> Option<f64> {
    let color = u32::from_str_radix(&hex[1..], 16).ok()?;
    let channel = |shift: u32| {
        let s = ((color >> shift) & 255) as f64 / 255.0;
        if s <= 0.04045 {
            s / 12.92
        } else {
            ((s + 0.055) / 1.055).powf(2.4)
        }
    };
    Some(0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct TypeRole {
    weight: u64,
    line_height: f64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Shadow {
    x: i8,
    y: i8,
    blur: u8,
    spread: i8,
    color: String,
}

fn bounded(value: &Value, min: f64, max: f64) -> Option<f64> {
    value.as_f64().filter(|number| (min..=max).contains(number))
}

fn theme_pixels(tokens: &BTreeMap<String, Value>, defaults: &Value, role: &str) -> f64 {
    tokens
        .get(role)
        .and_then(Value::as_f64)
        .unwrap_or_else(|| defaults[role].as_f64().expect("generated length default"))
}

/// The header is drawn by layout.css as `max(size-header, tallest control + divider)` for each width
/// class (`--header-fit-*`, generated from the same schema `header.classes`), for built-in themes and
/// files alike. A file that omits `size-header` therefore gets exactly the height its controls need.
/// A file that sets it must not set it below what any class needs.
fn fit_custom_header(tokens: &BTreeMap<String, Value>, defaults: &Value) -> Result<(), String> {
    let header = &TOKENS["header"];
    let height = header["height"].as_str().expect("generated header role");
    let Some(actual) = tokens.get(height).and_then(Value::as_f64) else {
        return Ok(());
    };
    let divider = header["divider"]
        .as_f64()
        .expect("generated header divider");
    let fits = header["classes"]
        .as_array()
        .expect("generated header classes")
        .iter()
        .all(|class| {
            let content = class["content"]
                .as_array()
                .expect("generated content roles")
                .iter()
                .map(|role| theme_pixels(tokens, defaults, role.as_str().unwrap()))
                .fold(0.0, f64::max);
            content + divider <= actual
        });
    if !fits || actual > header["maximum"].as_f64().unwrap() {
        return Err("header_fit".into());
    }
    Ok(())
}

fn check_custom_rail(tokens: &BTreeMap<String, Value>, defaults: &Value) -> Result<(), String> {
    let rail = &TOKENS["rail"];
    let width = theme_pixels(
        tokens,
        defaults,
        rail["width"].as_str().expect("generated rail role"),
    );
    let column = theme_pixels(
        tokens,
        defaults,
        rail["column"].as_str().expect("generated column role"),
    );
    let divider = rail["divider"].as_f64().expect("generated rail divider");
    let coarse_control = theme_pixels(
        tokens,
        defaults,
        rail["coarseControl"]
            .as_str()
            .expect("generated coarse control role"),
    );
    if width != column + divider || column < coarse_control {
        return Err("rail_fit".into());
    }
    Ok(())
}

fn accepts(rule: &Value, number: f64) -> bool {
    (rule["min"].as_f64().unwrap()..=rule["max"].as_f64().unwrap()).contains(&number)
}

fn validate(bytes: &[u8]) -> Result<(ThemeBase, BTreeMap<String, String>), String> {
    let file: ThemeFile = serde_json::from_slice(bytes).map_err(|_| "format".to_owned())?;
    if file.version != 1 {
        return Err("version".into());
    }
    let rules = TOKENS["tokens"].as_object().expect("generated token rules");
    let defaults = file.base.defaults();
    let mut palette: BTreeMap<&str, &str> = defaults
        .as_object()
        .expect("generated theme defaults")
        .iter()
        .filter_map(|(key, value)| Some((key.as_str(), value.as_str()?)))
        .collect();
    let mut values = BTreeMap::new();
    for (key, value) in &file.tokens {
        let rule = rules.get(key).ok_or("token")?;
        let css = match rule["kind"].as_str().unwrap_or_default() {
            "integer" => {
                let number = value.as_i64().ok_or("token")?;
                bounded(
                    value,
                    rule["min"].as_f64().unwrap(),
                    rule["max"].as_f64().unwrap(),
                )
                .ok_or("token")?;
                format!("{number}{}", rule["unit"].as_str().unwrap())
            }
            "number" => {
                let number = bounded(
                    value,
                    rule["min"].as_f64().unwrap(),
                    rule["max"].as_f64().unwrap(),
                )
                .ok_or("token")?;
                format!("{number}{}", rule["unit"].as_str().unwrap())
            }
            "font" => TOKENS["fonts"]
                .get(value.as_str().ok_or("token")?)
                .and_then(Value::as_str)
                .ok_or("token")?
                .to_owned(),
            "color" => {
                let hex = value.as_str().ok_or("token")?;
                if !hex_value(hex, rule["digits"].as_u64().unwrap() as usize) {
                    return Err("token".into());
                }
                palette.insert(key, hex);
                hex.to_owned()
            }
            // Checked jointly with the matching size role below.
            "type" => continue,
            "shadow" => {
                let shadow: Shadow = serde_json::from_value(value.clone()).map_err(|_| "token")?;
                if ![
                    ("x", f64::from(shadow.x)),
                    ("y", f64::from(shadow.y)),
                    ("blur", f64::from(shadow.blur)),
                    ("spread", f64::from(shadow.spread)),
                ]
                .into_iter()
                .all(|(role, value)| accepts(&rule[role], value))
                    || !hex_value(
                        &shadow.color,
                        rule["colorDigits"].as_u64().unwrap() as usize,
                    )
                {
                    return Err("token".into());
                }
                let unit = rule["unit"].as_str().unwrap();
                format!(
                    "{}{unit} {}{unit} {}{unit} {}{unit} {}",
                    shadow.x, shadow.y, shadow.blur, shadow.spread, shadow.color
                )
            }
            _ => return Err("token".into()),
        };
        values.insert(key.to_owned(), css);
    }
    for (key, rule) in rules {
        if rule["kind"] != "type" {
            continue;
        }
        let size_key = rule["size"].as_str().unwrap();
        let scale = file
            .tokens
            .get(key)
            .map(|value| serde_json::from_value::<TypeRole>(value.clone()))
            .transpose()
            .map_err(|_| "token")?;
        if scale.is_none() && !values.contains_key(size_key) {
            continue;
        }
        let unit = rules[size_key]["unit"].as_str().unwrap();
        let size = values
            .get(size_key)
            .cloned()
            .unwrap_or_else(|| format!("{}{unit}", defaults[size_key].as_f64().unwrap()));
        let (weight, height) = match scale {
            Some(scale) => {
                if !accepts(&rule["customWeight"], scale.weight as f64)
                    || !accepts(&rule["customLineHeight"], scale.line_height)
                {
                    return Err("token".into());
                }
                (scale.weight, scale.line_height.to_string())
            }
            None => (
                rule["weight"].as_u64().unwrap(),
                format!(
                    "{}{}",
                    rule["lineHeight"].as_f64().unwrap(),
                    rule["lineHeightUnit"].as_str().unwrap()
                ),
            ),
        };
        values.insert(
            key.to_owned(),
            format!(
                "{weight} {size}/{height} var(--{})",
                rule["family"].as_str().unwrap()
            ),
        );
    }
    fit_custom_header(&file.tokens, defaults)?;
    check_custom_rail(&file.tokens, defaults)?;
    let contrast = &TOKENS["contrast"];
    let minimum = contrast["minimum"]
        .as_f64()
        .expect("generated contrast floor");
    for (foreground, backgrounds) in contrast["pairs"]
        .as_object()
        .expect("generated contrast pairs")
    {
        for background in backgrounds.as_array().unwrap() {
            let background = background.as_str().unwrap();
            let fg = luminance(palette[foreground.as_str()]).expect("shipped foreground");
            let bg = luminance(palette[background]).expect("shipped background");
            if (fg.max(bg) + 0.05) / (fg.min(bg) + 0.05) < minimum {
                return Err(format!("contrast:{foreground}/{background}"));
            }
        }
    }
    Ok((file.base, values))
}

async fn theme_directory(data_dir: &Path) -> std::io::Result<Option<PathBuf>> {
    let dir = data_dir.join("studio").join("themes");
    let canonical = match tokio::fs::canonicalize(&dir).await {
        Ok(path) => path,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    if canonical
        != tokio::fs::canonicalize(data_dir)
            .await?
            .join("studio")
            .join("themes")
    {
        return Err(std::io::ErrorKind::PermissionDenied.into());
    }
    Ok(Some(canonical))
}

async fn read_theme(dir: &Path, id: &str) -> Result<Option<ValidatedTheme>, String> {
    let path = dir.join(format!("{id}.json"));
    match tokio::fs::symlink_metadata(&path).await {
        Ok(metadata) if metadata.is_file() => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        _ => return Err("read".into()),
    }
    let file = open_regular(&path, Some(dir)).await.map_err(|_| "read")?;
    let bytes = file.read_bounded(MAX_FILE).await.map_err(|_| "read")?;
    let (base, tokens) = validate(&bytes)?;
    let revision =
        Sha256::digest(&bytes)
            .iter()
            .fold(String::with_capacity(64), |mut hex, byte| {
                use std::fmt::Write;
                write!(hex, "{byte:02x}").expect("string write");
                hex
            });
    Ok(Some(ValidatedTheme {
        revision,
        base,
        tokens,
    }))
}

async fn load(data_dir: &Path) -> std::io::Result<BTreeMap<String, CatalogueEntry>> {
    let Some(canonical) = theme_directory(data_dir).await? else {
        return Ok(BTreeMap::new());
    };
    let mut files = tokio::fs::read_dir(&canonical).await?;
    let mut themes = BTreeMap::new();
    let mut count = 0;
    while let Some(entry) = files.next_entry().await? {
        count += 1;
        if count > MAX_ENTRIES {
            return Err(std::io::Error::other("theme directory limit"));
        }
        let filename = entry.file_name();
        let Some(id) = filename
            .to_str()
            .and_then(|name| name.strip_suffix(".json"))
            .filter(|id| slug(id))
        else {
            continue;
        };
        let entry = match read_theme(&canonical, id).await {
            Ok(Some(ValidatedTheme { revision, .. })) => CatalogueEntry::Ready { revision },
            Ok(None) => continue,
            Err(reason) => CatalogueEntry::Invalid { reason },
        };
        themes.insert(id.to_owned(), entry);
    }
    Ok(themes)
}

#[derive(Deserialize)]
pub(crate) struct Selection {
    id: String,
    revision: Option<String>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum Receipt {
    Confirmed {
        revision: String,
        base: ThemeBase,
        tokens: BTreeMap<String, String>,
    },
    Rejected {
        reason: String,
    },
}

async fn verify_selection(data_dir: &Path, selection: Selection) -> std::io::Result<Receipt> {
    let current = match theme_directory(data_dir).await? {
        Some(dir) => read_theme(&dir, &selection.id).await,
        None => Ok(None),
    };
    Ok(match current {
        Ok(Some(ValidatedTheme {
            revision,
            base,
            tokens,
        })) if selection
            .revision
            .as_ref()
            .is_none_or(|expected| expected == &revision) =>
        {
            Receipt::Confirmed {
                revision,
                base,
                tokens,
            }
        }
        Ok(Some(_)) => Receipt::Rejected {
            reason: "changed".into(),
        },
        Err(reason) => Receipt::Rejected { reason },
        Ok(None) => Receipt::Rejected {
            reason: "missing".into(),
        },
    })
}

pub(crate) async fn verify<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(selection): Json<Selection>,
) -> Response {
    if !authorized(&state, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    if !slug(&selection.id)
        || selection.revision.as_ref().is_some_and(|revision| {
            revision.len() != 64 || !revision.bytes().all(|byte| byte.is_ascii_hexdigit())
        })
    {
        return StatusCode::BAD_REQUEST.into_response();
    }
    match verify_selection(&state.config.data_dir, selection).await {
        Ok(receipt) => ([(header::CACHE_CONTROL, "no-store")], Json(receipt)).into_response(),
        Err(_) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

pub(crate) async fn catalog<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
) -> Response {
    if !authorized(&state, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    match load(&state.config.data_dir).await {
        Ok(themes) => ([(header::CACHE_CONTROL, "no-store")], Json(themes)).into_response(),
        Err(_) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn selection_rereads_only_the_requested_file_and_rejects_replacement() {
        struct Fixture(PathBuf);
        impl Drop for Fixture {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let fixture =
            Fixture(std::env::temp_dir().join(format!("studio-themes-{}", uuid::Uuid::new_v4())));
        let dir = fixture.0.join("studio").join("themes");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("marine.json");
        std::fs::write(&path, br#"{"version":1,"tokens":{"radius":5}}"#).unwrap();
        let original = load(&fixture.0).await.unwrap();
        let wire = serde_json::to_value(&original).unwrap();
        assert!(wire["marine"].get("tokens").is_none());
        let CatalogueEntry::Ready { revision } = &original["marine"] else {
            panic!("expected a ready theme");
        };
        let select = || {
            verify_selection(
                &fixture.0,
                Selection {
                    id: "marine".into(),
                    revision: Some(revision.clone()),
                },
            )
        };
        assert!(
            matches!(select().await.unwrap(), Receipt::Confirmed { base: ThemeBase::Console, tokens, .. } if tokens["radius"] == "5px")
        );
        for number in 1..MAX_ENTRIES {
            std::fs::create_dir(dir.join(format!("unrelated-{number}"))).unwrap();
        }
        assert_eq!(load(&fixture.0).await.unwrap().len(), 1);
        std::fs::create_dir(dir.join("unrelated-over-budget")).unwrap();
        assert!(load(&fixture.0).await.is_err());
        std::fs::write(&path, br#"{"version":1,"tokens":{"radius":6}}"#).unwrap();
        assert_eq!(
            select().await.unwrap(),
            Receipt::Rejected {
                reason: "changed".into()
            }
        );
        let restored = verify_selection(
            &fixture.0,
            Selection {
                id: "marine".into(),
                revision: None,
            },
        )
        .await
        .unwrap();
        assert!(matches!(restored, Receipt::Confirmed { tokens, .. } if tokens["radius"] == "6px"));
        std::fs::write(&path, br##"{"version":1,"tokens":{"fg":"#0a1220"}}"##).unwrap();
        assert_eq!(
            select().await.unwrap(),
            Receipt::Rejected {
                reason: "contrast:fg/bg".into()
            }
        );
        std::fs::remove_file(path).unwrap();
        assert_eq!(
            select().await.unwrap(),
            Receipt::Rejected {
                reason: "missing".into()
            }
        );
    }

    #[test]
    fn compiles_palette_typography_and_geometry_from_generated_roles() {
        let (_, tokens) = validate(br##"{"version":1,"tokens":{"accent":"#50cdfa","font-sans":"mono","size-title":25,"type-title":{"weight":650,"lineHeight":1.3},"space-8":9,"size-control":34,"radius":5}}"##).unwrap();
        assert_eq!(tokens["accent"], "#50cdfa");
        assert_eq!(
            tokens["font-sans"],
            TOKENS["fonts"]["mono"].as_str().unwrap()
        );
        assert_eq!(tokens["type-title"], "650 25px/1.3 var(--font-sans)");
        assert_eq!(tokens["size-control"], "34px");
        assert_eq!(tokens["space-8"], "9px");
        assert_eq!(tokens["radius"], "5px");
    }

    #[test]
    fn a_size_only_file_inherits_each_named_base() {
        for (name, expected) in [
            ("console", ThemeBase::Console),
            ("light", ThemeBase::Light),
            ("terminal", ThemeBase::Terminal),
        ] {
            let file = format!(r#"{{"version":1,"base":"{name}","tokens":{{"size-control":34}}}}"#);
            let (base, tokens) = validate(file.as_bytes()).unwrap();
            assert_eq!(base, expected);
            assert_eq!(
                tokens,
                BTreeMap::from([("size-control".into(), "34px".into())])
            );
        }
        assert_eq!(
            validate(br#"{"version":1,"tokens":{"size-control":34}}"#),
            validate(br#"{"version":1,"base":"console","tokens":{"size-control":34}}"#)
        );
    }

    #[test]
    fn checks_contrast_against_the_files_base() {
        assert!(validate(br##"{"version":1,"base":"light","tokens":{"fg":"#0a1220"}}"##).is_ok());
        assert_eq!(
            validate(br##"{"version":1,"base":"console","tokens":{"fg":"#0a1220"}}"##),
            Err("contrast:fg/bg".into())
        );
    }

    #[test]
    fn refuses_null_unknown_and_auto_bases() {
        for base in ["null", r#""auto""#, r#""another-file""#] {
            let file = format!(r#"{{"version":1,"base":{base},"tokens":{{}}}}"#);
            assert_eq!(validate(file.as_bytes()), Err("format".into()));
        }
    }

    #[test]
    fn custom_rail_fits_the_column_and_divider_with_inherited_defaults() {
        let valid =
            |tokens: &str| validate(format!(r#"{{"version":1,"tokens":{tokens}}}"#).as_bytes());
        assert!(valid("{}").is_ok());
        assert_eq!(
            valid(r#"{"size-shell-rail":38.25,"size-shell-column":62.5}"#),
            Err("rail_fit".into())
        );
        assert_eq!(
            valid(r#"{"size-shell-column":62.5}"#),
            Err("rail_fit".into())
        );
        assert_eq!(valid(r#"{"size-shell-rail":50}"#), Err("rail_fit".into()));
        assert_eq!(
            valid(r#"{"size-shell-rail":63.75}"#),
            Err("rail_fit".into())
        );
        assert_eq!(
            valid(r#"{"size-shell-rail":38.5,"size-shell-column":37.5,"size-touch":55}"#),
            Err("rail_fit".into())
        );
        assert_eq!(
            valid(r#"{"size-shell-rail":55,"size-shell-column":54,"size-touch":55}"#),
            Err("rail_fit".into())
        );
        assert!(valid(r#"{"size-shell-rail":56,"size-shell-column":55,"size-touch":55}"#).is_ok());
        assert!(valid(r#"{"size-shell-rail":63.5,"size-shell-column":62.5}"#).is_ok());
    }

    #[test]
    fn header_fit_checks_a_set_size_header_against_each_width_class() {
        let compiled =
            |tokens: &str| validate(format!(r#"{{"version":1,"tokens":{tokens}}}"#).as_bytes());
        // The file's own header is exactly its tallest control plus the divider: wide 32+1, narrow 44+1.
        assert!(compiled(r#"{"size-header":45}"#).is_ok());
        assert_eq!(compiled(r#"{"size-header":44}"#), Err("header_fit".into()));
        assert_eq!(compiled(r#"{"size-header":36}"#), Err("header_fit".into()));
        // Raising the touch target raises the narrow class only; wide still needs 33.
        assert!(
            compiled(
                r#"{"size-touch":55,"size-shell-column":55,"size-shell-rail":56,"size-header":56}"#
            )
            .is_ok()
        );
        assert_eq!(
            compiled(
                r#"{"size-touch":55,"size-shell-column":55,"size-shell-rail":56,"size-header":55}"#
            ),
            Err("header_fit".into())
        );
        // The wide class (control or brand mark) never exceeds the narrow one: touch is at least 44.
        assert!(compiled(r#"{"size-control":40,"size-brand-mark":30,"size-header":45}"#).is_ok());
        assert!(
            compiled(
                r#"{"size-touch":55,"size-shell-column":55,"size-shell-rail":56,"size-header":86}"#
            )
            .is_ok()
        );
        // The inset is padding, not part of the rule.
        assert!(compiled(r#"{"space-8":10,"space-12":15,"size-header":45}"#).is_ok());
    }

    #[test]
    fn a_file_that_does_not_set_size_header_emits_nothing_for_the_header() {
        let compiled =
            |tokens: &str| validate(format!(r#"{{"version":1,"tokens":{tokens}}}"#).as_bytes());
        // The layout draws every header from --header-fit-*, so no header value is compiled for a file.
        assert!(compiled("{}").unwrap().1.is_empty());
        for tokens in [
            r##"{"accent":"#50cdfa","radius":5}"##,
            r#"{"size-touch":55,"size-shell-column":55,"size-shell-rail":56,"space-12":15}"#,
            r#"{"size-control":30,"space-8":6}"#,
        ] {
            let values = compiled(tokens)
                .unwrap_or_else(|reason| panic!("{tokens}: {reason}"))
                .1;
            assert!(
                values
                    .keys()
                    .all(|key| !key.contains("header") && key != "size-header"),
                "{tokens}"
            );
        }
        assert_eq!(
            compiled(r#"{"size-header":48}"#).unwrap().1["size-header"],
            "48px"
        );
    }

    #[test]
    fn rejects_an_entire_file_on_bad_schema_values_or_resulting_contrast() {
        for tokens in [
            r#"{"layout":[]}"#,
            r#"{"font-sans":"url(https://example.invalid/font)"}"#,
            r#"{"radius":"5px"}"#,
            r#"{"size-touch":25}"#,
            r#"{"z-popover":35.5}"#,
            r#"{"type-title":{"weight":700,"lineHeight":0.3}}"#,
            r##"{"accent":"#abc"}"##,
        ] {
            assert_eq!(
                validate(format!(r#"{{"version":1,"tokens":{tokens}}}"#).as_bytes()),
                Err("token".into())
            );
        }
        assert_eq!(
            validate(br#"{"version":2,"tokens":{}}"#),
            Err("version".into())
        );
        assert_eq!(
            validate(br#"{"version":1,"tokens":{},"parts":[]}"#),
            Err("format".into())
        );
        assert_eq!(
            validate(br##"{"version":1,"tokens":{"fg":"#0a1220","radius":3}}"##),
            Err("contrast:fg/bg".into())
        );
    }
}

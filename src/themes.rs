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
    response::{
        IntoResponse, Response, Sse,
        sse::{Event, KeepAlive},
    },
};
use notify::{RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, path::Path, sync::LazyLock};

const MAX_FILE: u64 = 16384;
const MAX_ENTRIES: usize = 64;
const TOKEN_SOURCE: &str = include_str!("../web/designs/console/system/theme-schema.json");
static TOKENS: LazyLock<Value> =
    LazyLock::new(|| serde_json::from_str(TOKEN_SOURCE).expect("shipped token schema"));
const SURFACES: &[&str] = &[
    "bg",
    "panel",
    "raised",
    "inset",
    "stage",
    "accent-bg",
    "wait-bg",
    "bad-bg",
    "note-bg",
    "lead-bg",
    "need-bg",
    "err-bg",
    "bad-soft",
    "hover",
];
const TEXT_PAIRS: &[(&str, &[&str])] = &[
    ("fg", SURFACES),
    ("muted", SURFACES),
    ("accent", &["bg", "panel", "raised", "inset", "accent-bg"]),
    ("ok", &["bg", "panel"]),
    ("wait", &["bg", "panel", "raised", "wait-bg", "need-bg"]),
    ("bad", &["bg", "panel", "bad-bg", "bad-soft", "err-bg"]),
    ("on-accent", &["accent"]),
    ("on-wait", &["wait"]),
    ("on-bad", &["bad"]),
];

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ThemeFile {
    version: u64,
    tokens: BTreeMap<String, Value>,
}

#[derive(Debug, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum Theme {
    Ready {
        revision: String,
        tokens: BTreeMap<String, String>,
    },
    Invalid {
        reason: String,
    },
}

fn slug(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 32
        && name.as_bytes()[0].is_ascii_alphanumeric()
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn luminance(hex: &str) -> Option<f64> {
    if hex.len() != 7
        || !hex.starts_with('#')
        || !hex.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
    {
        return None;
    }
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

fn validate(bytes: &[u8]) -> Result<BTreeMap<String, String>, String> {
    let file: ThemeFile = serde_json::from_slice(bytes).map_err(|_| "format".to_owned())?;
    if file.version != 1 {
        return Err("version".into());
    }
    let rules = TOKENS["tokens"].as_object().expect("generated token rules");
    let mut palette: BTreeMap<&str, &str> = rules
        .iter()
        .filter_map(|(key, rule)| Some((key.as_str(), rule["value"].as_str()?)))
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
                let valid = if key == "scrim" {
                    hex.len() == 9
                        && hex.starts_with('#')
                        && hex.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
                } else {
                    luminance(hex).is_some()
                };
                if !valid {
                    return Err("token".into());
                }
                palette.insert(key, hex);
                hex.to_owned()
            }
            // Checked jointly with the matching size role below.
            "type" => continue,
            "shadow" => {
                let shadow: Shadow = serde_json::from_value(value.clone()).map_err(|_| "token")?;
                if !(-8..=8).contains(&shadow.x)
                    || !(-8..=12).contains(&shadow.y)
                    || shadow.blur > 24
                    || !(-4..=4).contains(&shadow.spread)
                    || shadow.color.len() != 9
                    || !shadow.color.starts_with('#')
                    || !shadow.color.as_bytes()[1..]
                        .iter()
                        .all(u8::is_ascii_hexdigit)
                {
                    return Err("token".into());
                }
                format!(
                    "{}px {}px {}px {}px {}",
                    shadow.x, shadow.y, shadow.blur, shadow.spread, shadow.color
                )
            }
            _ => return Err("token".into()),
        };
        values.insert(key.to_owned(), css);
    }
    for (key, rule) in rules {
        let Some(role) = key.strip_prefix("type-") else {
            continue;
        };
        let size_key = format!("size-{role}");
        let scale = file
            .tokens
            .get(key)
            .map(|value| serde_json::from_value::<TypeRole>(value.clone()))
            .transpose()
            .map_err(|_| "token")?;
        if scale.is_none() && !values.contains_key(&size_key) {
            continue;
        }
        let (weight, height) = scale.map_or_else(
            || {
                (
                    rule["weight"].as_u64().unwrap(),
                    rule["height"].as_f64().unwrap(),
                )
            },
            |scale| (scale.weight, scale.line_height),
        );
        if !(300..=800).contains(&weight) || !(1.2..=1.85).contains(&height) {
            return Err("token".into());
        }
        let size = values
            .get(&size_key)
            .cloned()
            .unwrap_or_else(|| format!("{}px", rule["size"].as_f64().unwrap()));
        values.insert(
            key.to_owned(),
            format!(
                "{weight} {size}/{height} {}",
                rule["family"].as_str().unwrap()
            ),
        );
    }
    for &(foreground, backgrounds) in TEXT_PAIRS {
        for &background in backgrounds {
            let fg = luminance(palette[foreground]).expect("shipped foreground");
            let bg = luminance(palette[background]).expect("shipped background");
            if (fg.max(bg) + 0.05) / (fg.min(bg) + 0.05) < 4.5 {
                return Err(format!("contrast:{foreground}/{background}"));
            }
        }
    }
    Ok(values)
}

async fn load(data_dir: &Path) -> std::io::Result<BTreeMap<String, Theme>> {
    let dir = data_dir.join("studio").join("themes");
    let canonical = match tokio::fs::canonicalize(&dir).await {
        Ok(path) => path,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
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
        let validated = async {
            if !entry.file_type().await.map_err(|_| "read")?.is_file() {
                return Err("read".into());
            }
            let file = open_regular(&entry.path(), Some(&canonical))
                .await
                .map_err(|_| "read")?;
            let bytes = file.read_bounded(MAX_FILE).await.map_err(|_| "read")?;
            validate(&bytes).map(|tokens| {
                (
                    Sha256::digest(&bytes).iter().fold(
                        String::with_capacity(64),
                        |mut hex, byte| {
                            use std::fmt::Write;
                            write!(hex, "{byte:02x}").expect("string write");
                            hex
                        },
                    ),
                    tokens,
                )
            })
        }
        .await;
        let theme = match validated {
            Ok((revision, tokens)) => Theme::Ready { revision, tokens },
            Err(reason) => Theme::Invalid { reason },
        };
        themes.insert(id.to_owned(), theme);
    }
    Ok(themes)
}

pub(crate) async fn catalog<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
) -> Response {
    let response = if !authorized(&state, &headers) {
        StatusCode::UNAUTHORIZED.into_response()
    } else {
        match load(&state.config.data_dir).await {
            Ok(themes) => Json(themes).into_response(),
            Err(_) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
        }
    };
    (
        [
            (header::CACHE_CONTROL, "no-store"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        response,
    )
        .into_response()
}

async fn watch_themes(
    data_dir: &Path,
) -> Result<
    (
        notify::RecommendedWatcher,
        std::sync::Arc<tokio::sync::Notify>,
    ),
    Box<dyn std::error::Error + Send + Sync>,
> {
    let studio = tokio::fs::canonicalize(data_dir).await?.join("studio");
    let canonical = tokio::fs::canonicalize(&studio).await?;
    if canonical != studio {
        return Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied).into());
    }
    let themes = studio.join("themes");
    let dirty = std::sync::Arc::new(tokio::sync::Notify::new());
    let mut watcher = notify::RecommendedWatcher::new(
        {
            let dirty = dirty.clone();
            move |event: notify::Result<notify::Event>| {
                if !event.as_ref().is_ok_and(|event| {
                    event.kind.is_access()
                        || !event
                            .paths
                            .iter()
                            .any(|path| path == &studio || path.starts_with(&themes))
                }) {
                    dirty.notify_one();
                }
            }
        },
        notify::Config::default().with_follow_symlinks(false),
    )?;
    watcher.watch(&canonical, RecursiveMode::Recursive)?;
    Ok((watcher, dirty))
}

pub(crate) async fn changes<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
) -> Response {
    if !authorized(&state, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let data_dir = state.config.data_dir.clone();
    let Ok((watcher, dirty)) = watch_themes(&data_dir).await else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let source = (watcher, dirty, data_dir, state.cancel.clone(), true);
    let stream = futures_util::stream::unfold(
        source,
        |(watcher, dirty, data_dir, cancel, initial)| async move {
            if !initial {
                tokio::select! {
                    _ = cancel.cancelled() => return None,
                    _ = dirty.notified() => {},
                }
            }
            let event = match load(&data_dir).await {
                Ok(themes) => Event::default().json_data(themes),
                Err(_) => Event::default().json_data(Option::<()>::None),
            };
            Some((event, (watcher, dirty, data_dir, cancel, false)))
        },
    );
    (
        [(header::CACHE_CONTROL, "no-store")],
        Sse::new(stream).keep_alive(KeepAlive::default()),
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn catalog_revalidates_the_whole_file_on_each_read() {
        struct Fixture(std::path::PathBuf);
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
        let catalog = load(&fixture.0).await.unwrap();
        assert!(
            matches!(&catalog["marine"], Theme::Ready { tokens, .. } if tokens["radius"] == "5px")
        );
        let (_watcher, dirty) = watch_themes(&fixture.0).await.unwrap();
        let changed = dirty.notified();
        std::fs::write(
            &path,
            br##"{"version":1,"tokens":{"radius":4,"fg":"#0a1220"}}"##,
        )
        .unwrap();
        tokio::time::timeout(std::time::Duration::from_secs(10), changed)
            .await
            .expect("native watcher did not publish");
        let catalog = load(&fixture.0).await.unwrap();
        assert!(
            matches!(&catalog["marine"], Theme::Invalid { reason } if reason == "contrast:fg/bg")
        );
    }

    #[test]
    fn compiles_palette_typography_and_geometry_from_generated_roles() {
        let tokens = validate(br##"{"version":1,"tokens":{"accent":"#50cdfa","font-sans":"mono","size-title":25,"type-title":{"weight":650,"lineHeight":1.3},"space-8":9,"size-control":34,"radius":5}}"##).unwrap();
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

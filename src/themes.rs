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
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{
        Arc, LazyLock,
        atomic::{AtomicBool, Ordering},
    },
};
use tokio::sync::{Notify, mpsc, oneshot, watch};
use tokio_util::sync::CancellationToken;

// Enough for a full token set; cap directory traversal and each catalogue's input at 1 MiB.
const MAX_FILE: u64 = 16 * 1024;
const MAX_ENTRIES: usize = 64;
const TOKEN_SOURCE: &str = include_str!("../web/designs/console/system/theme-schema.json");
static TOKENS: LazyLock<Value> =
    LazyLock::new(|| serde_json::from_str(TOKEN_SOURCE).expect("shipped token schema"));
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

fn fit_custom_header(
    tokens: &BTreeMap<String, Value>,
    output: &mut BTreeMap<String, String>,
) -> Result<(), String> {
    let header = &TOKENS["header"];
    let rules = &TOKENS["tokens"];
    let height = header["height"].as_str().expect("generated header role");
    let pixels = |role: &str| {
        tokens.get(role).and_then(Value::as_f64).unwrap_or_else(|| {
            rules[role]["default"]
                .as_f64()
                .expect("generated header default")
        })
    };
    let required = header["rows"]
        .as_array()
        .expect("generated header rows")
        .iter()
        .map(|row| {
            let content = row["content"]
                .as_array()
                .expect("generated content roles")
                .iter()
                .map(|role| pixels(role.as_str().unwrap()))
                .fold(0.0, f64::max);
            content
                + 2.0 * pixels(row["inset"].as_str().unwrap())
                + header["divider"].as_f64().unwrap()
        })
        .fold(0.0, f64::max);
    let actual = if tokens.contains_key(height) {
        pixels(height)
    } else {
        pixels(height).max(required)
    };
    if actual < required || actual > header["maximum"].as_f64().unwrap() {
        return Err("header_fit".into());
    }
    output.insert("custom-header-min".into(), format!("{required}px"));
    Ok(())
}

fn accepts(rule: &Value, number: f64) -> bool {
    (rule["min"].as_f64().unwrap()..=rule["max"].as_f64().unwrap()).contains(&number)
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
            .unwrap_or_else(|| format!("{}{unit}", rules[size_key]["default"].as_f64().unwrap()));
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
    fit_custom_header(&file.tokens, &mut values)?;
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

type Catalogue = Option<BTreeMap<String, Theme>>;

#[derive(Serialize)]
struct Publication {
    sequence: u64,
    files: Catalogue,
}

#[derive(Deserialize)]
pub(crate) struct Selection {
    id: String,
    revision: String,
}

#[derive(Serialize)]
struct Receipt {
    sequence: u64,
    confirmed: bool,
}

type Verification = (Selection, oneshot::Sender<Receipt>);

pub(crate) struct Source {
    publications: watch::Receiver<Arc<Publication>>,
    verify: mpsc::Sender<Verification>,
}

#[derive(Default)]
struct Changes {
    dirty: Notify,
    rebind: AtomicBool,
}

impl Changes {
    fn notify(&self, rebind: bool) {
        if rebind {
            self.rebind.store(true, Ordering::Release);
        }
        self.dirty.notify_one();
    }
}

fn watcher_for(
    path: &Path,
    handler: impl notify::EventHandler,
) -> notify::Result<notify::RecommendedWatcher> {
    let mut watcher = notify::RecommendedWatcher::new(
        handler,
        notify::Config::default().with_follow_symlinks(false),
    )?;
    watcher.watch(path, RecursiveMode::NonRecursive)?;
    Ok(watcher)
}

fn theme_watcher(
    dir: &Path,
    changes: &Arc<Changes>,
) -> notify::Result<Option<notify::RecommendedWatcher>> {
    match std::fs::symlink_metadata(dir) {
        Ok(metadata) if metadata.is_dir() => {}
        Ok(_) => return Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied).into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    }
    let watched = dir.to_owned();
    let changes = changes.clone();
    let watcher = watcher_for(
        dir,
        move |event: notify::Result<notify::Event>| match event {
            Ok(event) if event.kind.is_access() => {}
            Ok(event) => changes.notify(
                event.kind.is_create()
                    || event.kind.is_remove()
                    || matches!(
                        event.kind,
                        notify::EventKind::Modify(notify::event::ModifyKind::Name(_))
                    )
                    || event.paths.iter().any(|path| path == &watched),
            ),
            Err(_) => changes.notify(true),
        },
    )?;
    // kqueue needs individual file watches for in-place writes. Never descend into a child directory.
    #[cfg(target_os = "macos")]
    let mut watcher = watcher;
    #[cfg(target_os = "macos")]
    for entry in std::fs::read_dir(dir)?.take(MAX_ENTRIES) {
        let entry = entry?;
        let name = entry.file_name();
        if name
            .to_str()
            .and_then(|name| name.strip_suffix(".json"))
            .is_some_and(slug)
            && entry.file_type()?.is_file()
        {
            watcher
                .watch(&entry.path(), RecursiveMode::NonRecursive)
                .or_else(|error| match error.kind {
                    notify::ErrorKind::Io(ref cause)
                        if cause.kind() == std::io::ErrorKind::NotFound =>
                    {
                        Ok(())
                    }
                    _ => Err(error),
                })?;
        }
    }
    Ok(Some(watcher))
}

async fn covered_catalogue(
    data_dir: &Path,
    changes: &Changes,
    child: &notify::Result<Option<notify::RecommendedWatcher>>,
) -> Catalogue {
    let files = match child {
        Ok(Some(_)) => load(data_dir).await.ok(),
        Ok(None) => Some(BTreeMap::new()),
        Err(_) => None,
    };
    // A replacement noticed during the read invalidates its coverage.
    if changes.rebind.load(Ordering::Acquire) {
        None
    } else {
        files
    }
}

impl Source {
    pub(crate) async fn start(
        data_dir: PathBuf,
        cancel: CancellationToken,
    ) -> std::io::Result<Self> {
        let studio = tokio::fs::canonicalize(&data_dir).await?.join("studio");
        if tokio::fs::canonicalize(&studio).await? != studio {
            return Err(std::io::ErrorKind::PermissionDenied.into());
        }
        let changes = Arc::new(Changes::default());
        let dir = studio.join("themes");
        let parent = watcher_for(&studio, {
            let studio = studio.clone();
            let dir = dir.clone();
            let changes = changes.clone();
            move |event: notify::Result<notify::Event>| {
                if !event.as_ref().is_ok_and(|event| {
                    event.kind.is_access()
                        || (!event.need_rescan()
                            && !event
                                .paths
                                .iter()
                                .any(|path| path == &studio || path == &dir))
                }) {
                    changes.notify(true);
                }
            }
        })
        .map_err(std::io::Error::other)?;
        let mut child = theme_watcher(&dir, &changes);
        let first = Arc::new(Publication {
            sequence: 1,
            files: covered_catalogue(&data_dir, &changes, &child).await,
        });
        let (publish, publications) = watch::channel(first);
        let (verify, mut requests) = mpsc::channel::<Verification>(8);
        tokio::spawn(async move {
            let _parent = parent;
            let mut sequence = 1;
            loop {
                let request = tokio::select! {
                    _ = cancel.cancelled() => break,
                    _ = changes.dirty.notified() => None,
                    request = requests.recv() => {
                        let Some(request) = request else { break; };
                        Some(request)
                    }
                };
                // Verification and watcher-triggered publications use the same coverage decision.
                if changes.rebind.swap(false, Ordering::AcqRel)
                    || (request.is_some() && child.is_err())
                {
                    child = theme_watcher(&dir, &changes);
                }
                let files = covered_catalogue(&data_dir, &changes, &child).await;
                let confirmed = request.as_ref().is_some_and(|(selection, _)| {
                    matches!(files.as_ref().and_then(|files| files.get(&selection.id)),
                        Some(Theme::Ready { revision, .. }) if revision == &selection.revision)
                });
                sequence += 1;
                publish.send_replace(Arc::new(Publication { sequence, files }));
                if let Some((_, result)) = request {
                    let _ = result.send(Receipt {
                        sequence,
                        confirmed,
                    });
                }
            }
            drop(child);
        });
        Ok(Self {
            publications,
            verify,
        })
    }
}

async fn source<O: Owner>(state: &AppState<O>) -> std::io::Result<&Source> {
    state
        .themes
        .get_or_try_init(|| Source::start(state.config.data_dir.clone(), state.cancel.clone()))
        .await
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
        || selection.revision.len() != 64
        || !selection
            .revision
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit())
    {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let Ok(source) = source(&state).await else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let (result, receipt) = oneshot::channel();
    if source.verify.try_send((selection, result)).is_err() {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    match receipt.await {
        Ok(receipt) => ([(header::CACHE_CONTROL, "no-store")], Json(receipt)).into_response(),
        Err(_) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

pub(crate) async fn changes<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
) -> Response {
    if !authorized(&state, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let Ok(source) = source(&state).await else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let stream = futures_util::stream::unfold(
        (source.publications.clone(), true),
        |(mut publications, initial)| async move {
            if !initial {
                publications.changed().await.ok()?;
            }
            let event = Event::default().json_data(publications.borrow_and_update().as_ref());
            Some((event, (publications, false)))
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
    async fn shared_source_observes_creation_and_replacement_and_orders_rejection() {
        struct Fixture(PathBuf);
        impl Drop for Fixture {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let fixture =
            Fixture(std::env::temp_dir().join(format!("studio-themes-{}", uuid::Uuid::new_v4())));
        let studio = fixture.0.join("studio");
        std::fs::create_dir_all(&studio).unwrap();
        let cancel = CancellationToken::new();
        let source = Source::start(fixture.0.clone(), cancel.clone())
            .await
            .unwrap();
        let mut first = source.publications.clone();
        let mut second = source.publications.clone();
        let directory = studio.join("themes");
        std::fs::create_dir(&directory).unwrap();
        let path = directory.join("marine.json");
        std::fs::write(&path, br#"{"version":1,"tokens":{"radius":5}}"#).unwrap();
        let wait = |first: &Publication| matches!(first.files.as_ref().and_then(|files| files.get("marine")), Some(Theme::Ready { tokens, .. }) if tokens["radius"] == "5px");
        let revision = {
            let publication = tokio::time::timeout(
                std::time::Duration::from_secs(10),
                first.wait_for(|p| wait(p)),
            )
            .await
            .unwrap()
            .unwrap();
            let Theme::Ready { revision, .. } = &publication.files.as_ref().unwrap()["marine"]
            else {
                unreachable!()
            };
            revision.clone()
        };
        let parked = studio.join("parked");
        std::fs::rename(&directory, &parked).unwrap();
        std::fs::write(&directory, b"not a watchable theme directory").unwrap();
        tokio::time::timeout(
            std::time::Duration::from_secs(10),
            first.wait_for(|p| p.files.is_none()),
        )
        .await
        .unwrap()
        .unwrap();
        let (reply, receipt) = oneshot::channel();
        source
            .verify
            .try_send((
                Selection {
                    id: "marine".into(),
                    revision: revision.clone(),
                },
                reply,
            ))
            .unwrap();
        let receipt = receipt.await.unwrap();
        assert!(!receipt.confirmed);
        assert!(
            second
                .wait_for(|p| p.sequence >= receipt.sequence)
                .await
                .unwrap()
                .files
                .is_none()
        );
        std::fs::remove_file(&directory).unwrap();
        std::fs::rename(&parked, &directory).unwrap();
        tokio::time::timeout(
            std::time::Duration::from_secs(10),
            first.wait_for(|p| wait(p)),
        )
        .await
        .unwrap()
        .unwrap();
        let replaced = studio.join("replacement");
        std::fs::create_dir(&replaced).unwrap();
        std::fs::write(
            replaced.join("marine.json"),
            br##"{"version":1,"tokens":{"fg":"#0a1220"}}"##,
        )
        .unwrap();
        std::fs::rename(&directory, studio.join("retired")).unwrap();
        std::fs::rename(&replaced, &directory).unwrap();
        let invalid = |p: &Publication| matches!(p.files.as_ref().and_then(|files| files.get("marine")), Some(Theme::Invalid { reason }) if reason == "contrast:fg/bg");
        tokio::time::timeout(
            std::time::Duration::from_secs(10),
            first.wait_for(|p| invalid(p)),
        )
        .await
        .unwrap()
        .unwrap();
        let (reply, receipt) = oneshot::channel();
        source
            .verify
            .try_send((
                Selection {
                    id: "marine".into(),
                    revision,
                },
                reply,
            ))
            .unwrap();
        let receipt = tokio::time::timeout(std::time::Duration::from_secs(10), receipt)
            .await
            .unwrap()
            .unwrap();
        assert!(!receipt.confirmed);
        let publication = second
            .wait_for(|p| p.sequence >= receipt.sequence)
            .await
            .unwrap();
        assert!(invalid(&publication));
        cancel.cancel();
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
    fn custom_header_checks_composed_usable_height() {
        let file = |tokens: &str| format!(r#"{{"version":1,"tokens":{tokens}}}"#);
        let tall = file(r#"{"size-touch":55,"space-12":15}"#);
        assert_eq!(
            validate(tall.as_bytes()).unwrap()["custom-header-min"],
            "86px"
        );
        let short = file(r#"{"size-header":60,"size-touch":55,"space-12":15}"#);
        assert_eq!(validate(short.as_bytes()), Err("header_fit".into()));
        assert_eq!(
            validate(file(r#"{"size-header":86,"size-touch":55,"space-12":15}"#).as_bytes())
                .unwrap()["size-header"],
            "86px"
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

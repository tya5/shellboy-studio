//! Finding apps: Core's `artifact.list` and `artifact.get` are the only registry. An app is an artifact
//! whose latest version URI uses the `shellboy-app:` scheme; nothing is cached or kept here.
use serde::Serialize;
use serde_json::Value;
use shellboy::protocol::{ArtifactGetArgs, ArtifactListArgs, Command, ThreadListArgs};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Component, Path, PathBuf};

/// `artifact.list` serves 1 to 32 rows a page (Core's `docs/design/thread-artifacts.md`).
const LIST_PAGE: u32 = 32;
const LOOKUP_MAX_PAGES: usize = 16;
const SCHEME: &str = "shellboy-app";

/// What a listing shows. `name` is the artifact ID, which also names the route and the sender label.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct AppEntry {
    pub name: String,
    pub title: String,
    pub thread: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thread_title: Option<String>,
}

/// The latest saved version of an artifact, as the owner reports it.
#[derive(Debug, Clone)]
pub struct Latest {
    pub artifact: String,
    pub thread: String,
    pub title: String,
    pub version: i64,
    pub uri: String,
    pub mime: Option<String>,
}

/// What kind of local content a version asks Studio to open.
#[derive(Debug, Clone, PartialEq)]
pub enum Kind {
    /// A `shellboy-app:` folder: `index.html` and the files it loads, with the app API.
    App(PathBuf),
    /// Any other artifact of type `text/html`: one static page, without the API or its neighbours.
    Page,
}

impl Latest {
    pub(super) fn folder_key(&self) -> Option<String> {
        use sha2::{Digest, Sha256};
        let folder = app_folder(&self.uri)?;
        Some(
            Sha256::digest(folder.as_os_str().as_encoded_bytes())
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect(),
        )
    }

    pub fn kind(&self) -> Option<Kind> {
        if let Some(folder) = app_folder(&self.uri) {
            return Some(Kind::App(folder));
        }
        let html = self.mime.as_deref().is_some_and(|mime| {
            mime.split(';')
                .next()
                .unwrap_or_default()
                .trim()
                .eq_ignore_ascii_case("text/html")
        });
        // An HTML page is a single local file, not a remote URL.
        let local = Path::new(&self.uri).is_absolute() || has_scheme(&self.uri, "file");
        (html && local).then_some(Kind::Page)
    }
}

fn has_scheme(uri: &str, scheme: &str) -> bool {
    uri.get(..scheme.len() + 1).is_some_and(|head| {
        head[..scheme.len()].eq_ignore_ascii_case(scheme) && head.ends_with(':')
    })
}

/// The folder of a `shellboy-app:` URI. The scheme is compared without case and the rest must be an
/// absolute path, as Core requires.
pub fn app_folder(uri: &str) -> Option<PathBuf> {
    has_scheme(uri, SCHEME)
        .then(|| PathBuf::from(&uri[SCHEME.len() + 1..]))
        .filter(|folder| folder.is_absolute())
}

fn latest_of(value: &Value) -> Option<Latest> {
    let text = |at: &str| value.pointer(at).and_then(Value::as_str).map(str::to_owned);
    Some(Latest {
        artifact: text("/artifact_id")?,
        thread: text("/thread_id")?,
        title: text("/latest/title")?,
        version: value.pointer("/latest/version")?.as_i64()?,
        uri: text("/latest/uri")?,
        mime: text("/latest/mime"),
    })
}

/// Lexically validate a relative path before Studio checks its resolved target.
pub fn safe_relative(path: &str) -> Option<PathBuf> {
    if path.is_empty() || path.contains('\0') || path.contains('\\') {
        return None;
    }
    let p = Path::new(path);
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::Normal(part) => out.push(part),
            Component::CurDir => {}
            _ => return None,
        }
    }
    (out.components().next().is_some()).then_some(out)
}

/// One artifact's latest version. The owner's error is returned as it came.
pub async fn latest<F, Fut>(call: &F, artifact: &str) -> Result<Latest, Value>
where
    F: Fn(Command) -> Fut,
    Fut: std::future::Future<Output = Result<Value, Value>>,
{
    let value = call(Command::ArtifactGet(ArtifactGetArgs {
        artifact_id: artifact.to_owned(),
        version: None,
        cursor: None,
        limit: Some(1),
    }))
    .await?;
    latest_of(&value)
        .filter(|found| found.artifact == artifact)
        .ok_or_else(|| serde_json::json!({"code": "invalid_reply", "message": "Studio could not read the artifact reply from Core"}))
}

async fn read_page<F, Fut>(
    call: &F,
    thread: Option<&str>,
    cursor: Option<String>,
) -> Result<Value, Value>
where
    F: Fn(Command) -> Fut,
    Fut: std::future::Future<Output = Result<Value, Value>>,
{
    call(Command::ArtifactList(ArtifactListArgs {
        thread_id: thread.map(str::to_owned),
        scheme: thread.is_none().then(|| SCHEME.into()),
        cursor,
        limit: LIST_PAGE,
    }))
    .await
}

/// Resolve an ordinary reply's portable folder name. An unfinished walk is
/// never proof of uniqueness, even when the admitted pages contain a match.
pub(super) async fn resolve_folder<F, Fut>(call: &F, name: &str) -> Result<Vec<Latest>, super::Fail>
where
    F: Fn(Command) -> Fut,
    Fut: std::future::Future<Output = Result<Value, Value>>,
{
    let unknown = || {
        (
            "unknown_app",
            "No registered app has that folder name".into(),
        )
    };
    let ambiguous = || {
        (
            "ambiguous_app",
            "Could not finish checking registered apps for that folder name".into(),
        )
    };
    if name.is_empty()
        || name.contains(['/', '\\'])
        || name.chars().any(|ch| ch <= '\u{001f}')
        || matches!(name, "." | "..")
    {
        return Err((
            "invalid_app_folder",
            "App lookup requires a folder basename".into(),
        ));
    }
    let mut cursor = None;
    let mut cursors = BTreeSet::new();
    let mut found = Vec::<Latest>::new();
    for _ in 0..LOOKUP_MAX_PAGES {
        let page = read_page(call, None, cursor)
            .await
            .map_err(super::owner_fail)?;
        let items = page
            .get("items")
            .and_then(Value::as_array)
            .ok_or_else(ambiguous)?;
        for item in items {
            let app = latest_of(item).ok_or_else(ambiguous)?;
            let folder = app_folder(&app.uri).ok_or_else(ambiguous)?;
            if folder.file_name().and_then(|part| part.to_str()) != Some(name) {
                continue;
            }
            if !found
                .iter()
                .any(|previous| previous.artifact == app.artifact)
            {
                found.push(app);
            }
        }
        match page.get("next_cursor") {
            None | Some(Value::Null) => {
                return if found.is_empty() {
                    Err(unknown())
                } else {
                    Ok(found)
                };
            }
            Some(Value::String(next)) if !next.is_empty() && cursors.insert(next.clone()) => {
                cursor = Some(next.clone())
            }
            _ => return Err(ambiguous()),
        }
    }
    Err(ambiguous())
}

/// One Core page in its requested scope. All apps uses Core's owner-wide scheme filter and
/// creation order; the Thread view keeps Core's Thread order. Forward the opaque cursor unchanged.
pub async fn list<F, Fut>(
    call: &F,
    thread: Option<&str>,
    cursor: Option<String>,
) -> Result<(Vec<AppEntry>, Option<String>), Value>
where
    F: Fn(Command) -> Fut,
    Fut: std::future::Future<Output = Result<Value, Value>>,
{
    let page = read_page(call, thread, cursor).await?;
    let mut apps: Vec<_> = page["items"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let found = latest_of(item)?;
            let Kind::App(_) = found.kind()? else {
                return None;
            };
            Some(AppEntry {
                name: found.artifact,
                title: found.title,
                thread: found.thread,
                thread_title: None,
            })
        })
        .collect();
    if thread.is_none() && !apps.is_empty() {
        let ids: BTreeSet<_> = apps.iter().map(|app| app.thread.clone()).collect();
        if let Ok(threads) = call(Command::ThreadList(ThreadListArgs {
            thread_ids: Some(ids.into_iter().collect()),
            ..Default::default()
        }))
        .await
            && let Some(rows) = threads["items"].as_array()
        {
            let titles: BTreeMap<_, _> = rows
                .iter()
                .filter_map(|row| Some((row["thread_id"].as_str()?, row["title"].as_str()?)))
                .collect();
            for app in &mut apps {
                app.thread_title = titles
                    .get(app.thread.as_str())
                    .map(|title| (*title).to_owned());
            }
        }
    }
    Ok((apps, page["next_cursor"].as_str().map(str::to_owned)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn portable_names_require_a_unique_match_in_a_complete_walk() {
        let app = |id: &str, parent: &str| {
            let folder = std::env::temp_dir().join(parent).join("board");
            serde_json::json!({"artifact_id": id, "thread_id":"owner", "latest": {
                "title":"Not the lookup key", "version":1, "uri":format!("shellboy-app:{}", folder.display()),
            }})
        };
        let first = app("one", "project-a");
        let second = app("two", "project-b");
        let lookup = |tail: Value, name| {
            let first = first.clone();
            async move {
                resolve_folder(
                    &|command| {
                        let Command::ArtifactList(args) = command else {
                            panic!("not a catalogue read")
                        };
                        assert_eq!(args.thread_id, None);
                        assert_eq!(args.scheme.as_deref(), Some(SCHEME));
                        let page = if args.cursor.is_none() {
                            serde_json::json!({"items":[first], "next_cursor":"next"})
                        } else {
                            assert_eq!(args.cursor.as_deref(), Some("next"));
                            tail.clone()
                        };
                        std::future::ready(Ok(page))
                    },
                    name,
                )
                .await
            }
        };
        assert_eq!(
            lookup(serde_json::json!({"items":[]}), "board")
                .await
                .unwrap()[0]
                .artifact,
            "one"
        );
        assert_eq!(
            lookup(serde_json::json!({"items":[second]}), "board")
                .await
                .unwrap()
                .iter()
                .map(|app| app.artifact.as_str())
                .collect::<BTreeSet<_>>(),
            BTreeSet::from(["one", "two"])
        );
        assert_eq!(
            lookup(
                serde_json::json!({"items":[], "next_cursor":"next"}),
                "board"
            )
            .await
            .unwrap_err()
            .0,
            "ambiguous_app"
        );
        assert_eq!(
            lookup(serde_json::json!({"items":[]}), "Not the lookup key")
                .await
                .unwrap_err()
                .0,
            "unknown_app"
        );
    }

    #[tokio::test]
    async fn invalid_folder_is_a_refusal_before_catalogue_read() {
        for name in ["", ".", "..", "dir/board", "dir\\board", "bad\u{001f}name"] {
            let refusal = resolve_folder(
                &|_| -> std::future::Ready<Result<Value, Value>> {
                    panic!("invalid folder must not read the catalogue")
                },
                name,
            )
            .await
            .unwrap_err();
            assert_eq!(refusal.0, "invalid_app_folder");
        }
        let result = resolve_folder(
            &|_| std::future::ready(Ok(serde_json::json!({"items":[]}))),
            &"é".repeat(128),
        )
        .await;
        assert_eq!(result.unwrap_err().0, "unknown_app");
    }

    #[test]
    fn folders_and_paths() {
        let folder = std::env::temp_dir().join("kanban");
        let uri = format!("shellboy-app:{}", folder.display());
        assert_eq!(app_folder(&uri), Some(folder.clone()));
        assert_eq!(
            app_folder(&format!("Shellboy-App:{}", folder.display())),
            Some(folder),
            "the scheme has no case"
        );
        for bad in [
            "shellboy-app:relative",
            "file:///x",
            "/x",
            "shellboy-app",
            "",
        ] {
            assert_eq!(app_folder(bad), None, "{bad}");
        }
        assert_eq!(safe_relative("a/./b.txt"), Some(PathBuf::from("a/b.txt")));
        for bad in [
            "",
            "..",
            "../x",
            "a/../../x",
            "/etc/passwd",
            "a\\b",
            "a\0b",
            ".",
        ] {
            assert_eq!(safe_relative(bad), None, "{bad}");
        }
    }
}

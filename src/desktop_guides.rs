//! Reconcile only Studio's old registrations on the exact managed owner.
use crate::owner::Owner;
use serde_json::Value;
use shellboy::protocol::{Command, LayerArgs, LayerListArgs, Page};
use std::path::Path;

async fn selected(owner: &impl Owner, instance: &str, command: Command) -> Result<Value, String> {
    let reply = owner
        .call_selected(instance, command, None)
        .await
        .map_err(|e| e.message)?;
    if !reply.ok {
        return Err(reply
            .error
            .map(|e| e.message)
            .unwrap_or_else(|| "owner refused guide reconciliation".into()));
    }
    reply
        .result
        .ok_or_else(|| "guide reconciliation reply has no result".into())
}

// Studio wrote exactly <data>/studio/agent-pointer.md in extra_instructions;
// its old Docs names/paths were studio=<data>/studio/docs and
// recipes=<bundle Resources>/recipes (beside shellboy.exe on Windows).
// Core v0.22.0 canonicalized folders before saving these exact paths.
pub(super) async fn reconcile(owner: &impl Owner, instance: &str, data: &Path, resources: &Path) {
    let outcome = tokio::time::timeout(std::time::Duration::from_secs(10), async {
        if let Err(error) = remove_pointer(owner, instance, data).await {
            warn(&error);
        }
        #[cfg(feature = "docs-remove-expected-path")]
        for (name, path) in [
            ("studio", data.join("studio").join("docs")),
            ("recipes", resources.join("recipes")),
        ] {
            if let Err(error) = remove_docs(owner, instance, name, &path).await {
                warn(&error);
            }
        }
        #[cfg(not(feature = "docs-remove-expected-path"))]
        let _ = resources;
    })
    .await;
    if outcome.is_err() {
        warn("timed out");
    }
}

fn warn(error: &str) {
    crate::diagnostics::line(&format!(
        "shellboy-studio: legacy guide reconciliation: {error}"
    ));
}

async fn remove_pointer(owner: &impl Owner, instance: &str, data: &Path) -> Result<(), String> {
    let native = data.join("studio").join("agent-pointer.md");
    let (Some(native), Some(data)) = (native.to_str(), data.to_str()) else {
        return Err("legacy instruction path is not UTF-8".into());
    };
    // The browser registration used slashes even on Windows.
    let browser = format!(
        "{}/studio/agent-pointer.md",
        data.trim_end_matches(['/', '\\'])
    );
    let mut cursor = None;
    loop {
        let page: Page<Value> = serde_json::from_value(
            selected(
                owner,
                instance,
                Command::LayerList(LayerListArgs {
                    thread_id: None,
                    limit: 50,
                    cursor,
                }),
            )
            .await?,
        )
        .map_err(|e| e.to_string())?;
        for row in page.items {
            if row["scope"] != "global"
                || row["read_only"] != false
                || row["source"]["kind"] != "file"
                || !row["source"]["path"]
                    .as_str()
                    .is_some_and(|path| path == native || path == browser)
            {
                continue;
            }
            let field = |key: &str| {
                row[key]
                    .as_str()
                    .map(str::to_owned)
                    .ok_or_else(|| format!("legacy instruction layer is missing {key}"))
            };
            // The registration ID changes even when an update keeps the public layer ID.
            let result = selected(
                owner,
                instance,
                Command::LayerRemove(LayerArgs {
                    owner: Some(field("owner")?),
                    id: Some(field("id")?),
                    registration_id: Some(field("registration_id")?),
                    thread_id: None,
                    file: None,
                    text: None,
                    order: None,
                }),
            )
            .await?;
            if result["removed"] != true {
                warn("the legacy instruction layer changed; left it alone");
            }
        }
        cursor = page.next_cursor;
        if cursor.is_none() {
            return Ok(());
        }
    }
}

#[cfg(feature = "docs-remove-expected-path")]
async fn remove_docs(
    owner: &impl Owner,
    instance: &str,
    name: &str,
    path: &Path,
) -> Result<(), String> {
    use shellboy::protocol::{DocsSourceListArgs, DocsSourceListResult, DocsSourceRemoveArgs};

    let listed: DocsSourceListResult = serde_json::from_value(
        selected(
            owner,
            instance,
            Command::DocsSourceList(DocsSourceListArgs {}),
        )
        .await?,
    )
    .map_err(|e| e.to_string())?;
    if let Some(row) = listed.items.iter().find(|row| row.name == name) {
        let canonical = tokio::fs::canonicalize(path)
            .await
            .map_err(|e| format!("cannot verify legacy Docs source {name}: {e}"))?;
        if row.path.as_os_str() != canonical.as_os_str() {
            return Ok(());
        }
        let path = canonical.to_str().ok_or("legacy Docs path is not UTF-8")?;
        let result = selected(
            owner,
            instance,
            Command::DocsSourceRemove(DocsSourceRemoveArgs {
                name: name.into(),
                expected_path: Some(path.into()),
            }),
        )
        .await?;
        if result["removed"] != true {
            warn("the legacy Docs source changed; left it alone");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use shellboy::protocol::{ApiError, Origin, Response};
    use std::sync::Mutex;

    struct Managed {
        exact: Value,
        removes: Mutex<Vec<LayerArgs>>,
    }

    impl Owner for Managed {
        async fn call(
            &self,
            _: Command,
            _: Option<String>,
            _: Option<Origin>,
        ) -> Result<Response<Value>, ApiError> {
            panic!("reconciliation requires the selected managed instance")
        }

        async fn call_selected(
            &self,
            instance: &str,
            command: Command,
            _: Option<&mut (dyn FnMut(&str) + Send)>,
        ) -> Result<Response<Value>, ApiError> {
            assert_eq!(instance, "managed");
            let result = match command {
                Command::LayerList(args) => {
                    assert_eq!(args.thread_id, None);
                    if args.cursor.is_none() {
                        let mut launch = self.exact.clone();
                        launch["read_only"] = true.into();
                        let mut unrelated = self.exact.clone();
                        unrelated["source"]["path"] = "other/studio/agent-pointer.md".into();
                        json!({"items": [launch, unrelated], "next_cursor": "second"})
                    } else {
                        assert_eq!(args.cursor.as_deref(), Some("second"));
                        json!({"items": [self.exact]})
                    }
                }
                Command::LayerRemove(args) => {
                    self.removes.lock().unwrap().push(args);
                    json!({"removed": false}) // the registration changed after the read
                }
                _ => panic!("unexpected command"),
            };
            Ok(Response::success("managed:operation", result))
        }
    }

    #[tokio::test]
    async fn removes_only_exact_saved_pointer_with_registration_precondition() {
        let data = std::env::temp_dir().join("fixture");
        let owner = Managed {
            exact: json!({"scope": "global", "read_only": false, "owner": "user", "id": "saved",
                "source": {"kind": "file", "path": data.join("studio").join("agent-pointer.md")},
                "registration_id": "observed"}),
            removes: Mutex::new(Vec::new()),
        };
        remove_pointer(&owner, "managed", &data).await.unwrap();
        let removes = owner.removes.lock().unwrap();
        assert_eq!(removes.len(), 1);
        assert_eq!(removes[0].id.as_deref(), Some("saved"));
        assert_eq!(removes[0].owner.as_deref(), Some("user"));
        assert_eq!(removes[0].thread_id, None);
        assert_eq!(removes[0].registration_id.as_deref(), Some("observed"));
    }
}

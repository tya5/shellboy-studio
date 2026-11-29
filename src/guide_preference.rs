//! Bridge-owned opt-out: absent means registration is enabled.
use std::{fs, io, path::Path};

pub fn enabled(dir: &Path) -> io::Result<bool> {
    match fs::read_to_string(dir.join("guide-preference.json")) {
        Ok(value) => serde_json::from_str::<serde_json::Value>(&value)
            .ok()
            .and_then(|v| v.get("enabled").and_then(|x| x.as_bool()))
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "invalid guide preference")),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(true),
        Err(error) => Err(error),
    }
}

pub fn set_enabled(dir: &Path, value: bool) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    let temporary = dir.join(format!(".agent-guide-{}.tmp", uuid::Uuid::new_v4()));
    let result = fs::write(
        &temporary,
        serde_json::json!({ "enabled": value }).to_string(),
    )
    .and_then(|()| fs::rename(&temporary, dir.join("guide-preference.json")));
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result
}

/// Reconcile the pointer through the owner's public, hash-checked configuration API.
#[cfg(feature = "next-shellboy")]
pub async fn register<O: crate::owner::Owner>(
    owner: &O,
    config_dir: &Path,
    data_dir: &Path,
) -> Result<(), String> {
    use shellboy::protocol::{Command, ConfigChange, ConfigGetArgs, ConfigSetArgs};
    if !enabled(config_dir).map_err(|e| e.to_string())? {
        return Ok(());
    }
    let response = owner
        .call(Command::ConfigGet(ConfigGetArgs {}), None, None)
        .await
        .map_err(|e| e.message)?;
    if !response.ok {
        return Err(response
            .error
            .map(|e| e.message)
            .unwrap_or_else(|| "config.get failed".into()));
    }
    let result = response.result.ok_or("config.get missing result")?;
    let Some(file) = result.get("file") else {
        return Ok(());
    };
    if file.get("valid").and_then(|v| v.as_bool()) != Some(true) {
        return Err("configuration file is invalid".into());
    }
    let Some(paths) = file
        .pointer("/values/extra_instructions")
        .and_then(|v| v.as_array())
    else {
        return Ok(());
    };
    if !paths.iter().all(|p| p.is_string()) {
        return Err("invalid extra_instructions".into());
    }
    let pointer = data_dir.join("studio").join("agent-pointer.md");
    let pointer = pointer.to_str().ok_or("non-UTF-8 pointer path")?;
    if paths.iter().any(|p| p.as_str() == Some(pointer)) {
        return Ok(());
    }
    let hash = file
        .get("content_hash")
        .and_then(|v| v.as_str())
        .ok_or("config.get missing content hash")?;
    let mut paths = paths.clone();
    paths.push(serde_json::Value::String(pointer.to_owned()));
    let changes = vec![ConfigChange {
        field: "extra_instructions".into(),
        value: Some(serde_json::Value::Array(paths)),
    }];
    let command = Command::ConfigSet(ConfigSetArgs {
        expected_hash: Some(hash.into()),
        changes,
    });
    let response = owner
        .call_announcing(command, None, &mut |_| {})
        .await
        .map_err(|e| e.message)?;
    if !response.ok {
        return Err(response
            .error
            .map(|e| e.message)
            .unwrap_or_else(|| "config.set failed".into()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #[cfg(feature = "next-shellboy")]
    #[tokio::test]
    async fn registration_succeeds_on_two_starts_with_same_owner() {
        use crate::owner::Owner;
        use serde_json::{Value, json};
        use shellboy::protocol::{ApiError, Command, ErrorCode, Origin, Response};
        use std::sync::{
            Arc, Mutex,
            atomic::{AtomicUsize, Ordering},
        };

        struct ConfigOwner {
            config: Mutex<Value>,
            epoch: AtomicUsize,
            writes: AtomicUsize,
            operation_ids: Mutex<Vec<String>>,
        }

        impl Owner for ConfigOwner {
            async fn call(
                &self,
                command: Command,
                operation_id: Option<String>,
                _origin: Option<Origin>,
            ) -> Result<Response<Value>, ApiError> {
                match command {
                    Command::ConfigGet(_) => Ok(Response::success(
                        "read",
                        json!({
                            "file": {
                                "valid": true,
                                "content_hash": "fixture-hash",
                                "values": self.config.lock().unwrap().clone()
                            }
                        }),
                    )),
                    Command::ConfigSet(args) => {
                        let id = operation_id.expect("config.set uses announced operation ID");
                        assert!(
                            id.starts_with(&format!(
                                "epoch-{}.",
                                self.epoch.load(Ordering::SeqCst)
                            ))
                        );
                        self.operation_ids.lock().unwrap().push(id);
                        for change in args.changes {
                            if change.field == "extra_instructions" {
                                self.config.lock().unwrap()["extra_instructions"] =
                                    change.value.expect("extra_instructions value");
                            }
                        }
                        self.writes.fetch_add(1, Ordering::SeqCst);
                        Ok(Response::success("write", json!({})))
                    }
                    _ => Err(ApiError::new(
                        ErrorCode::InvalidArgument,
                        "unexpected command",
                    )),
                }
            }

            async fn call_announcing(
                &self,
                command: Command,
                origin: Option<Origin>,
                announce: &mut (dyn FnMut(&str) + Send),
            ) -> Result<Response<Value>, ApiError> {
                let n = self.writes.load(Ordering::SeqCst) + 1;
                let id = format!("epoch-{}.op-{n}", self.epoch.load(Ordering::SeqCst));
                announce(&id);
                self.call(command, Some(id), origin).await
            }
        }

        let root = std::env::temp_dir().join(format!(
            "studio-guide-registration-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let config_dir = root.join("config");
        let data_dir = root.join("data");
        let pointer = data_dir.join("studio").join("agent-pointer.md");
        let owner = Arc::new(ConfigOwner {
            config: Mutex::new(json!({"extra_instructions": []})),
            epoch: AtomicUsize::new(4),
            writes: AtomicUsize::new(0),
            operation_ids: Mutex::new(Vec::new()),
        });

        super::register(owner.as_ref(), &config_dir, &data_dir)
            .await
            .unwrap();
        assert_eq!(
            owner.config.lock().unwrap()["extra_instructions"][0],
            pointer.to_str().unwrap()
        );
        owner.epoch.store(5, Ordering::SeqCst);
        super::register(owner.as_ref(), &config_dir, &data_dir)
            .await
            .unwrap();

        assert_eq!(owner.writes.load(Ordering::SeqCst), 1);
        assert_eq!(
            owner.operation_ids.lock().unwrap().as_slice(),
            ["epoch-4.op-1"]
        );
        assert_eq!(
            owner.config.lock().unwrap()["extra_instructions"],
            json!([pointer.to_str().unwrap()])
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn preference_is_persistent_and_invalid_values_fail_closed() {
        let dir = std::env::temp_dir().join(format!("studio-pref-{}", uuid::Uuid::new_v4()));
        assert!(super::enabled(&dir).unwrap());
        super::set_enabled(&dir, false).unwrap();
        assert!(!super::enabled(&dir).unwrap());
        std::fs::write(dir.join("guide-preference.json"), "bad").unwrap();
        assert!(super::enabled(&dir).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}

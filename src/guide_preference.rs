//! Bridge-owned opt-out: absent means managed launch guides are enabled.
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

#[cfg(test)]
mod tests {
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

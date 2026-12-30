//! App-declared launch parameters are inputs, not file access or storage scopes.
use crate::artifact_content::{self, ReadFileError};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, path::Path};

const MAX_MANIFEST_BYTES: u64 = 32 * 1024;
const MAX_DECLARATIONS: usize = 16;
const MAX_NAME_BYTES: usize = 40;
const MAX_LABEL_BYTES: usize = 120;
const MAX_CHOICES: usize = 32;
const MAX_VALUE_BYTES: usize = 1024;
const MAX_QUERY_BYTES: usize = 4096;

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Param {
    name: String,
    label: String,
    #[serde(default)]
    required: bool,
    kind: Kind,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    choices: Vec<Choice>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Text,
    Folder,
    Choice,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Choice {
    value: String,
    label: String,
}

#[derive(Default, Deserialize)]
pub(super) struct Manifest {
    #[serde(default)]
    pub params: Vec<Param>,
    #[serde(default)]
    pub viewer_file: bool,
}

pub(super) type Values = BTreeMap<String, String>;

fn label(value: &str) -> bool {
    value.len() <= MAX_LABEL_BYTES
        && !value.trim().is_empty()
        && !value.chars().any(char::is_control)
}

fn input(value: &str) -> bool {
    !value.is_empty() && value.len() <= MAX_VALUE_BYTES && !value.chars().any(char::is_control)
}

fn identifier(name: &str) -> bool {
    name.len() <= MAX_NAME_BYTES
        && name.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Read only the manifest inside the owner-qualified app directory. Missing means
/// the existing manifest-free app format; an unreadable declaration is not empty.
pub(super) async fn read(folder: &Path) -> Result<Manifest, super::Fail> {
    let root = tokio::fs::canonicalize(folder)
        .await
        .map_err(|_| super::content_unreachable())?;
    let file = match artifact_content::open_regular(&root.join("app.json"), Some(&root)).await {
        Ok(file) => file,
        Err(ReadFileError::Missing) => return Ok(Manifest::default()),
        Err(_) => return Err(("invalid_manifest", "App manifest is not readable".into())),
    };
    let bytes = file
        .read_bounded(MAX_MANIFEST_BYTES)
        .await
        .map_err(|error| {
            let message = match error {
                ReadFileError::TooLarge => "App manifest exceeds 32 KiB",
                _ => "App manifest is not readable",
            };
            ("invalid_manifest", message.into())
        })?;
    manifest(&bytes).map_err(|message| ("invalid_manifest", message.into()))
}

fn manifest(bytes: &[u8]) -> Result<Manifest, &'static str> {
    let manifest: Manifest = serde_json::from_slice(bytes).map_err(|_| "Invalid app.json")?;
    let params = &manifest.params;
    if manifest.viewer_file
        && !params
            .iter()
            .any(|param| param.name == "path" && param.required && matches!(param.kind, Kind::Text))
    {
        return Err("Viewer file reads require a required text path parameter");
    }
    if params.len() > MAX_DECLARATIONS {
        return Err("Too many launch parameters");
    }
    for (index, param) in params.iter().enumerate() {
        if !identifier(&param.name)
            || !label(&param.label)
            || params[..index].iter().any(|p| p.name == param.name)
        {
            return Err("Invalid or duplicate launch parameter declaration");
        }
        match param.kind {
            Kind::Choice if !param.choices.is_empty() && param.choices.len() <= MAX_CHOICES => {
                for (index, choice) in param.choices.iter().enumerate() {
                    if !input(&choice.value)
                        || !label(&choice.label)
                        || param.choices[..index]
                            .iter()
                            .any(|c| c.value == choice.value)
                    {
                        return Err("Invalid or duplicate launch choice");
                    }
                }
            }
            Kind::Text | Kind::Folder if param.choices.is_empty() => {}
            _ => return Err("Launch choices must be declared only for choice fields"),
        }
    }
    Ok(manifest)
}

#[cfg(test)]
fn declarations(bytes: &[u8]) -> Result<Vec<Param>, &'static str> {
    manifest(bytes).map(|manifest| manifest.params)
}

/// Check the launch against the current manifest. The map contains only values;
/// neither validating nor comparing a folder opens it or resolves aliases.
pub(super) fn validate(
    params: &[Param],
    values: &Values,
) -> Result<(), (&'static str, Option<String>)> {
    let mut encoded_bytes = 0;
    for (name, value) in values {
        let Some(param) = params.iter().find(|p| p.name == *name) else {
            return Err(("Unknown launch parameter", None));
        };
        if !input(value)
            || !match param.kind {
                Kind::Text => true,
                Kind::Folder => Path::new(value).is_absolute(),
                Kind::Choice => param.choices.iter().any(|c| c.value == *value),
            }
        {
            return Err(("Invalid launch parameter value", Some(name.clone())));
        }
        // Include query separators and count UTF-8 bytes as encodeURIComponent does.
        encoded_bytes += name.len()
            + 2
            + value
                .bytes()
                .map(|b| {
                    if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
                        1
                    } else {
                        3
                    }
                })
                .sum::<usize>();
        if encoded_bytes > MAX_QUERY_BYTES {
            return Err((
                "Launch parameters are too large for a bookmark",
                Some(name.clone()),
            ));
        }
    }
    if let Some(param) = params
        .iter()
        .find(|p| p.required && !values.contains_key(&p.name))
    {
        return Err((
            "Missing required launch parameter",
            Some(param.name.clone()),
        ));
    }
    Ok(())
}

/// The accepted values as the form shows them, in its order: a choice by its label, any other value as given.
pub(super) fn labels<'a>(params: &'a [Param], values: &'a Values) -> Vec<&'a str> {
    params
        .iter()
        .filter_map(|param| {
            let value = values.get(&param.name)?;
            let choice = param.choices.iter().find(|choice| choice.value == *value);
            Some(choice.map_or(value.as_str(), |choice| choice.label.as_str()))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_declaration_order_and_rejects_ambiguous_manifest() {
        assert!(
            declarations(br#"{"title":"Existing app"}"#)
                .unwrap()
                .is_empty()
        );
        let params = declarations(br#"{"params":[{"name":"view","label":"View","kind":"choice","choices":[{"value":"overview","label":"Overview"}]},{"name":"repo","label":"Repository","kind":"folder"}]}"#).unwrap();
        assert_eq!(
            params.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(),
            ["view", "repo"]
        );
        for invalid in [
            r#"{"params":[{"name":"view","kind":"text","label":"View"},{"name":"view","kind":"text","label":"Other"}]}"#,
            r#"{"params":[{"name":"view","kind":"choice","label":"View","choices":[{"value":"a","label":"A"},{"value":"a","label":"B"}]}]}"#,
            r#"{"params":[{"name":"repo","kind":"folder","label":" "}]}"#,
            r#"{"params":null}"#,
        ] {
            assert!(declarations(invalid.as_bytes()).is_err());
        }
    }

    #[test]
    fn validates_values_without_reading_the_folder() {
        let params = declarations(br#"{"params":[{"name":"repo","kind":"folder","label":"Repository","required":true},{"name":"mode","kind":"choice","label":"Mode","choices":[{"value":"diff","label":"Diff"}]},{"name":"note","kind":"text","label":"Note"},{"name":"extra","kind":"text","label":"Extra"}]}"#).unwrap();
        let root = if cfg!(windows) {
            r"C:\not-opened"
        } else {
            "/not-opened"
        };
        let mut values = Values::new();
        assert!(validate(&params, &values).is_err());
        values.insert("repo".into(), "relative".into());
        assert!(validate(&params, &values).is_err());
        values.insert("repo".into(), root.into());
        assert!(validate(&params, &values).is_ok());
        values.insert("mode".into(), "stale".into());
        assert!(validate(&params, &values).is_err());
        values.insert("mode".into(), "diff".into());
        assert!(validate(&params, &values).is_ok());
        assert_eq!(labels(&params, &values), [root, "Diff"]);
        values.insert("unknown".into(), "value".into());
        assert!(validate(&params, &values).is_err());
        values.remove("unknown");
        values.insert("note".into(), "%".repeat(MAX_VALUE_BYTES));
        values.insert("extra".into(), "%".repeat(MAX_VALUE_BYTES));
        assert!(validate(&params, &values).is_err());
    }
}

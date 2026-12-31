//! Home profile and selection wire contract. This module does not access storage.
use serde::{Deserialize, Serialize};

pub const MAX_PROFILE_BYTES: usize = 4096;
pub const MAX_SELECTION_BYTES: usize = 16 * 1024;
pub const STANDARD_REVISION: &str = "standard";
pub const UNREADABLE_REVISION: &str = "unreadable";

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Refusal {
    Unauthorized,
    Forbidden,
    InvalidSlug,
    Missing,
    TooLarge,
    InvalidFormat,
    InvalidDigest,
    InvalidThread,
    Stale,
    /// The request names a data directory this bridge does not serve.
    OtherDirectory,
    Unavailable,
    Busy,
    /// A page's own load waited its whole time for a shared permit.
    TimedOut,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    Questions,
    Schedule,
    Usage,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Profile {
    version: u8,
    pub title: String,
    pub sources: Vec<Source>,
}

impl Profile {
    pub fn parse(bytes: &[u8]) -> Result<Self, Refusal> {
        if bytes.len() > MAX_PROFILE_BYTES {
            return Err(Refusal::TooLarge);
        }
        if bytes.iter().find(|byte| !byte.is_ascii_whitespace()) != Some(&b'{') {
            return Err(Refusal::InvalidFormat);
        }
        let profile: Self = serde_json::from_slice(bytes).map_err(|_| Refusal::InvalidFormat)?;
        let title = &profile.title;
        let sources = &profile.sources;
        if profile.version != 1
            || title.is_empty()
            || title.trim() != title
            || title.chars().count() > 64
            || title.chars().any(|c| {
                c.is_control() || matches!(c, '\u{061c}' | '\u{200e}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
            })
            || !(1..=3).contains(&sources.len())
            || sources.iter().enumerate().any(|(i, source)| sources[..i].contains(source))
        {
            return Err(Refusal::InvalidFormat);
        }
        Ok(profile)
    }
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Record {
    pub version: u8,
    pub slug: String,
    pub digest: String,
    pub source: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub schedule_thread_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Write<R> {
    Keep { revision: String, record: R },
    Reset { revision: String },
}

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BrokenReason {
    TooLarge,
    Version,
    Malformed,
    NotAFile,
}

#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Selection<R> {
    Standard {
        revision: String,
    },
    Kept {
        revision: String,
        record: R,
    },
    Broken {
        revision: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        reason: Option<BrokenReason>,
    },
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, path::Path};

    #[test]
    fn home_profile_corpus() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("web/test/fixtures/home");
        for (folder, valid) in [("valid", true), ("invalid", false)] {
            let entries: Vec<_> = fs::read_dir(root.join(folder)).unwrap().collect();
            assert!(!entries.is_empty());
            for entry in entries {
                let path = entry.unwrap().path();
                let result = Profile::parse(&fs::read(&path).unwrap());
                assert_eq!(result.is_ok(), valid, "{}: {result:?}", path.display());
            }
        }
    }
}

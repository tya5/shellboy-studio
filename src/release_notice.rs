//! The desktop server owns a single bounded release check per launch. No retries or redirects.
use std::{fs, io, path::Path, time::Duration};

const RELEASES: &str = "https://api.github.com/repos/tya5/shellboy-studio/releases?per_page=10";
const MAX_RESPONSE: usize = 1024 * 1024;
const OPT_OUT: &str = "release-check-disabled";

pub fn enabled(dir: &Path) -> io::Result<bool> {
    dir.join(OPT_OUT).try_exists().map(|exists| !exists)
}

pub fn set_enabled(dir: &Path, enabled: bool) -> io::Result<()> {
    let marker = dir.join(OPT_OUT);
    if enabled {
        match fs::remove_file(marker) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            result => result,
        }
    } else {
        fs::create_dir_all(dir)?;
        fs::write(marker, b"")
    }
}

#[derive(serde::Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
}

fn newer(bytes: &[u8], running: &str) -> Option<String> {
    let running = semver::Version::parse(running).ok()?;
    serde_json::from_slice::<Vec<Release>>(bytes)
        .ok()?
        .into_iter()
        .filter(|release| !release.draft && !release.prerelease)
        .filter_map(|release| {
            let tag = release.tag_name.strip_prefix('v')?;
            let version = semver::Version::parse(tag).ok()?;
            (version.pre.is_empty() && version.build.is_empty() && version > running)
                .then_some((version, release.tag_name))
        })
        .max_by(|(a, _), (b, _)| a.cmp(b))
        .map(|(_, tag)| tag)
}

pub async fn check(dir: &Path) -> Option<String> {
    check_release_list(dir, RELEASES).await
}

async fn check_release_list(dir: &Path, url: &str) -> Option<String> {
    if !matches!(enabled(dir), Ok(true)) {
        return None;
    }
    let client = reqwest::Client::builder()
        .user_agent("shellboy-studio")
        .timeout(Duration::from_secs(5))
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .build()
        .ok()?;
    let mut response = client.get(url).send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if chunk.len() > MAX_RESPONSE - bytes.len() {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    newer(&bytes, env!("CARGO_PKG_VERSION"))
}

#[cfg(test)]
mod tests {
    #[tokio::test]
    async fn desktop_check_is_one_request_and_never_follows_redirects_or_checks_when_disabled() {
        use axum::{Router, response::Redirect, routing::get};
        use std::sync::{
            Arc,
            atomic::{AtomicUsize, Ordering},
        };
        let path = std::env::temp_dir().join(format!("studio-release-{}", uuid::Uuid::new_v4()));
        let count = Arc::new(AtomicUsize::new(0));
        let seen = count.clone();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/releases", listener.local_addr().unwrap());
        let router = Router::new().fallback(get(move || {
            seen.fetch_add(1, Ordering::Relaxed);
            async { Redirect::temporary("/other") }
        }));
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        assert!(super::enabled(&path).unwrap());
        assert_eq!(super::check_release_list(&path, &url).await, None);
        assert_eq!(count.load(Ordering::Relaxed), 1);
        super::set_enabled(&path, false).unwrap();
        assert_eq!(super::check_release_list(&path, &url).await, None);
        assert_eq!(count.load(Ordering::Relaxed), 1);
        super::set_enabled(&path, true).unwrap();
        assert!(super::enabled(&path).unwrap());
        std::fs::remove_dir(path).unwrap();
        server.abort();
        let _ = server.await;
    }

    #[test]
    fn only_newer_published_stable_versions_qualify() {
        let releases = br#"[
          {"tag_name":"v9.0.0","draft":true,"prerelease":false},
          {"tag_name":"v8.0.0","draft":false,"prerelease":true},
          {"tag_name":"v2.10.0","draft":false,"prerelease":false},
          {"tag_name":"v2.9.0","draft":false,"prerelease":false},
          {"tag_name":"v3.0.0/evil","draft":false,"prerelease":false}
        ]"#;
        assert_eq!(super::newer(releases, "2.8.0").as_deref(), Some("v2.10.0"));
        assert_eq!(super::newer(releases, "2.10.0"), None);
        assert_eq!(super::newer(b"malformed", "2.8.0"), None);
    }
}

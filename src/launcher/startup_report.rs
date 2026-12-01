//! Self-contained recovery surface when the Studio HTTP server is unavailable.
use std::path::Path;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cause {
    Settings,
    Storage,
    MissingCore,
    Port,
    Server,
    Verification,
    OtherDirectory,
    Browser,
}

impl Cause {
    // Private exit statuses from our own bundle-server child, never from Core.
    #[cfg(any(
        target_os = "macos",
        windows,
        all(target_os = "linux", feature = "linux-desktop")
    ))]
    pub fn child_exit_code(self) -> u8 {
        match self {
            Self::Settings => 64,
            Self::Storage => 65,
            Self::MissingCore => 66,
            Self::Port => 67,
            Self::Verification => 68,
            _ => 1,
        }
    }

    #[cfg(any(
        target_os = "macos",
        windows,
        all(target_os = "linux", feature = "linux-desktop")
    ))]
    pub(crate) fn from_child_exit(code: Option<i32>) -> Self {
        [
            Self::Settings,
            Self::Storage,
            Self::MissingCore,
            Self::Port,
            Self::Verification,
        ]
        .into_iter()
        .find(|cause| Some(i32::from(cause.child_exit_code())) == code)
        .unwrap_or(Self::Server)
    }

    fn guidance(self) -> (&'static str, &'static str) {
        match self {
            Self::Settings => (
                "Startup settings are unavailable",
                "Check the selected configuration and directory, then open Studio again.",
            ),
            Self::Storage => (
                "Studio cannot use its settings or log folder",
                "Check that your account can write to the Studio settings folder. On a managed computer, ask IT to check access, then open Studio again.",
            ),
            Self::MissingCore => (
                "The bundled Core is missing",
                "Extract the complete Studio download and open Studio from the extracted folder.",
            ),
            Self::Port => (
                "Studio could not open a local port",
                "Check local network restrictions or ask IT for help, then open Studio again.",
            ),
            Self::Server => (
                "The Studio server could not start",
                "Check the Studio log if it exists, then open Studio again.",
            ),
            Self::Verification => (
                "Studio could not verify its server",
                "Check the Studio log, then open Studio again. This does not stop an existing server.",
            ),
            Self::OtherDirectory => (
                "Studio is open with another data directory",
                "Use Exit in the already-running Studio, then open Studio again with the directory you want.",
            ),
            Self::Browser => (
                "The browser could not open the Studio tab",
                "Check your default browser settings, then open Studio again.",
            ),
        }
    }
}

#[derive(Debug)]
pub struct Failure {
    pub cause: Cause,
    pub detail: String,
    pub data_dir: Option<std::path::PathBuf>,
}

impl Failure {
    pub fn new(cause: Cause, detail: impl Into<String>) -> Self {
        Self {
            cause,
            detail: detail.into(),
            data_dir: None,
        }
    }
}

fn text(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

pub fn page(failure: &Failure, settings: Option<&Path>) -> String {
    let (title, next) = failure.cause.guidance();
    let path = |name| {
        settings.map_or_else(
            || "Not known".into(),
            |dir| dir.join(name).display().to_string(),
        )
    };
    let data = failure
        .data_dir
        .as_deref()
        .map_or_else(|| "Not resolved".into(), |p| p.display().to_string());
    let rows = [
        ("What happened", failure.detail.clone()),
        ("Data directory", data),
        ("Studio log", path("studio.log")),
        ("Core log", path("owner.log")),
    ];
    let rows: String = rows
        .into_iter()
        .map(|(label, value)| format!("<dt>{label}</dt><dd>{}</dd>", text(&value)))
        .collect();
    let tokens = include_str!("../../web/designs/console/system/tokens/console.css");
    let light = include_str!("../../web/designs/console/system/tokens/light.css");
    let empty = include_str!("../../web/designs/console/system/components/EmptyState/style.css");
    let header = include_str!("../../web/designs/console/system/components/PageHeader/style.css");
    format!(
        concat!(
            "<!doctype html><html lang=en data-ds=light><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>",
            "<meta http-equiv=Content-Security-Policy content=\"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">",
            "<title>Startup troubleshooting - Shellboy Studio</title><style>{tokens}{light}{empty}{header}",
            "*{{box-sizing:border-box}}body{{margin:0;background:var(--panel);color:var(--fg);font:var(--type-body)}}",
            "header{{padding:var(--space-12) var(--space-24);background:var(--bg);border-bottom:1px solid var(--line)}}header span{{margin-left:var(--space-16);color:var(--muted)}}",
            "main{{padding:var(--space-24);max-width:80ch;display:grid;gap:var(--space-24)}}",
            "section+section{{border-top:1px solid var(--line);padding-top:var(--space-16)}}h2{{margin:0;font:var(--type-heading)}}",
            "dl{{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:var(--space-8) var(--space-16)}}dt{{color:var(--muted)}}dd{{margin:0;overflow-wrap:anywhere;white-space:pre-wrap}}",
            "button{{font:var(--type-label);color:inherit;border:0;background:transparent;border-radius:var(--radius-s);min-height:var(--size-control);padding:0 var(--space-12);cursor:pointer}}button:hover{{background:var(--hover)}}",
            "</style><header><strong>Shellboy Studio</strong><span>Local troubleshooting page</span></header><main>",
            "<div class=page-header-copy><h1>Startup troubleshooting</h1></div><section class=empty-state-root aria-labelledby=cause>",
            "<svg class=i viewBox='0 0 24 24' fill=none stroke=currentColor stroke-width=1.7 aria-hidden=true><circle cx=12 cy=12 r=9/><path d='M12 7v6m0 3v1' stroke-linecap=round/></svg>",
            "<h2 id=cause>{title}</h2><p>{next}</p></section><section aria-labelledby=details><h2 id=details>Startup details</h2><dl>{rows}</dl>",
            "<button type=button>Copy details</button><p role=status></p></section></main>",
            "<script>document.querySelector('button').onclick=async()=>{{const dl=document.querySelector('dl'), status=document.querySelector('[role=status]');",
            "try{{await navigator.clipboard.writeText(document.querySelector('#cause').textContent+'\\n'+Array.from(dl.querySelectorAll('dt')).map(dt=>dt.textContent+': '+dt.nextElementSibling.textContent).join('\\n'));status.textContent='Details copied.'}}",
            "catch{{const range=document.createRange(), selection=getSelection();range.selectNodeContents(dl);selection.removeAllRanges();selection.addRange(range);status.textContent='Use your browser Copy command to copy the selected details.'}}}};</script></html>"
        ),
        tokens = tokens,
        light = light,
        empty = empty,
        header = header,
        title = title,
        next = next,
        rows = rows
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(any(
        target_os = "macos",
        windows,
        all(target_os = "linux", feature = "linux-desktop")
    ))]
    #[test]
    fn bundle_server_preserves_typed_failures_without_parsing_details() {
        for cause in [
            Cause::Settings,
            Cause::Storage,
            Cause::MissingCore,
            Cause::Port,
            Cause::Verification,
        ] {
            assert_eq!(
                Cause::from_child_exit(Some(i32::from(cause.child_exit_code()))),
                cause
            );
        }
        for code in [None, Some(0), Some(1), Some(7), Some(255)] {
            assert_eq!(Cause::from_child_exit(code), Cause::Server);
        }
    }

    #[test]
    fn each_local_cause_has_manual_recovery_and_escaped_details() {
        for cause in [
            Cause::Settings,
            Cause::Storage,
            Cause::MissingCore,
            Cause::Port,
            Cause::Server,
            Cause::Verification,
            Cause::OtherDirectory,
            Cause::Browser,
        ] {
            let html = page(&Failure::new(cause, "<img src=x>&"), None);
            assert!(html.contains("What happened") && html.contains("Copy details"));
            assert!(html.contains("&lt;img src=x&gt;&amp;"));
            assert!(!html.contains("<img src=x>"));
            assert!(!html.contains(">Retry</button>") && !html.contains("End that process"));
        }
    }
}

//! Direct browser-to-Studio locality. Authentication and owner locality are separate.
use axum::http::{HeaderMap, header, uri::Authority};
use std::net::SocketAddr;

use crate::{
    owner::Owner,
    server::{AppState, authorized},
};

#[derive(Clone, Copy)]
pub(crate) enum RequestKind {
    Post,
    TeamPost,
    ExportPost,
    Read,
    Navigation,
}

#[derive(PartialEq, Eq)]
pub(crate) enum BrowserAccess {
    Local,
    Remote,
}

pub(crate) fn admit<O: Owner>(
    state: &AppState<O>,
    peer: Option<SocketAddr>,
    headers: &HeaderMap,
    request: RequestKind,
) -> Option<BrowserAccess> {
    if state.rescue_thread.is_some() || !authorized(state, headers) {
        return None;
    }
    let post = matches!(
        request,
        RequestKind::Post | RequestKind::TeamPost | RequestKind::ExportPost
    );
    let local = !matches!(request, RequestKind::TeamPost)
        && direct_browser(state.config.listen, peer, headers, post);
    let site = headers.get("sec-fetch-site");
    let same_origin = site.is_some_and(|v| v == "same-origin");
    let single_site = headers.get_all("sec-fetch-site").iter().count() <= 1;
    let single_host = headers.get_all(header::HOST).iter().count() == 1;
    let post_origin = || {
        headers.get_all(header::ORIGIN).iter().count() == 1
            && headers
                .get(header::ORIGIN)
                .and_then(|v| v.to_str().ok())
                .is_some_and(|o| o.starts_with("http://") || o.starts_with("https://"))
    };
    let valid = match request {
        // Retain the existing shared file-action policy, separate from export.
        RequestKind::Post if state.auth.is_disabled() => {
            single_host
                && post_origin()
                && single_site
                && (site.is_none() || same_origin)
                && (local || extra_host(state, headers))
        }
        // Team requests already passed the authenticated front and are never local.
        RequestKind::Post | RequestKind::TeamPost => post_origin(),
        RequestKind::ExportPost => {
            single_host && post_origin() && single_site && !site.is_some_and(|v| v == "cross-site")
        }
        RequestKind::Read => {
            single_host && single_site && (same_origin || site.is_none_or(|v| v == "none"))
        }
        RequestKind::Navigation => {
            single_host
                && single_site
                && (same_origin || (local && site.is_some_and(|v| v == "none")))
                && headers.get_all("sec-fetch-mode").iter().count() == 1
                && headers
                    .get("sec-fetch-mode")
                    .is_some_and(|v| v == "navigate")
        }
    };
    valid.then_some(if local {
        BrowserAccess::Local
    } else {
        BrowserAccess::Remote
    })
}

fn extra_host<O: Owner>(state: &AppState<O>, headers: &HeaderMap) -> bool {
    let Some(host) = headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        .and_then(|host| host.parse::<Authority>().ok())
    else {
        return false;
    };
    let name = host.host().trim_matches(['[', ']']);
    !name.eq_ignore_ascii_case("localhost")
        && !name
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback())
        && state
            .config
            .extra_hosts
            .iter()
            .any(|extra| extra.eq_ignore_ascii_case(name))
}

fn direct_browser(
    listen: SocketAddr,
    peer: Option<SocketAddr>,
    headers: &HeaderMap,
    require_origin: bool,
) -> bool {
    if !listen.ip().is_loopback()
        || !peer.is_some_and(|peer| peer.ip().is_loopback())
        || headers.keys().any(|name| {
            name.as_str().starts_with("x-forwarded-")
                || matches!(name.as_str(), "forwarded" | "via" | "x-real-ip")
        })
        || headers.get_all(header::HOST).iter().count() != 1
    {
        return false;
    }
    let Some(host) = headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
    else {
        return false;
    };
    let Ok(authority) = host.parse::<Authority>() else {
        return false;
    };
    if authority.port_u16().unwrap_or(80) != listen.port()
        || !matches!(
            authority.host().to_ascii_lowercase().as_str(),
            "localhost" | "127.0.0.1" | "[::1]"
        )
    {
        return false;
    }
    match headers.get_all(header::ORIGIN).iter().count() {
        0 => !require_origin,
        1 => headers[header::ORIGIN] == format!("http://{host}").as_str(),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requires_direct_peer_authority_and_matching_origin() {
        let listen = "127.0.0.1:3000".parse().unwrap();
        let peer = Some("127.0.0.1:50000".parse().unwrap());
        let mut headers = HeaderMap::new();
        headers.insert(header::HOST, "localhost:3000".parse().unwrap());
        headers.insert(header::ORIGIN, "http://localhost:3000".parse().unwrap());
        assert!(direct_browser(listen, peer, &headers, true));
        assert!(!direct_browser(listen, None, &headers, true));
        headers.insert("via", "1.1 proxy".parse().unwrap());
        assert!(!direct_browser(listen, peer, &headers, true));
        headers.remove("via");
        headers.insert(header::ORIGIN, "http://127.0.0.1:3000".parse().unwrap());
        assert!(!direct_browser(listen, peer, &headers, true));
    }
}

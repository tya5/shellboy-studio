//! Direct browser-to-Studio locality. Authentication and owner locality are separate.
use axum::http::{HeaderMap, header, uri::Authority};
use std::net::SocketAddr;

use crate::{
    owner::Owner,
    server::{AppState, authorized, origin_ok},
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
    let team = matches!(request, RequestKind::TeamPost);
    // Team requests already passed the authenticated front and are never local.
    // Keep the established browser restrictions when the public bridge has no session cookie.
    // Team POSTs already have an authenticated front and retain their own admission.
    let no_auth = state.auth.is_disabled() && !team;
    let site = headers.get("sec-fetch-site");
    let same_origin = site.is_some_and(|v| v == "same-origin");
    let safe_read = same_origin || site.is_some_and(|v| v == "none");
    let single_site = headers.get_all("sec-fetch-site").iter().count() <= 1;
    let export = matches!(request, RequestKind::ExportPost);
    let post = matches!(
        request,
        RequestKind::Post | RequestKind::TeamPost | RequestKind::ExportPost
    );
    let exact_post_origin = post && (no_auth || export);
    if exact_post_origin
        && (headers.get_all(header::HOST).iter().count() != 1 || !origin_ok(headers))
    {
        return None;
    }
    let valid = match request {
        RequestKind::Post | RequestKind::TeamPost | RequestKind::ExportPost => {
            headers.get_all(header::ORIGIN).iter().count() == 1
                && headers
                    .get(header::ORIGIN)
                    .and_then(|v| v.to_str().ok())
                    .is_some_and(|o| o.starts_with("http://") || o.starts_with("https://"))
                && (!no_auth || (single_site && (site.is_none() || same_origin)))
        }
        RequestKind::Read => single_site && (safe_read || (!no_auth && site.is_none())),
        RequestKind::Navigation => {
            single_site
                && (same_origin || (no_auth && safe_read))
                && headers.get_all("sec-fetch-mode").iter().count() == 1
                && headers
                    .get("sec-fetch-mode")
                    .is_some_and(|v| v == "navigate")
        }
    };
    if !valid {
        return None;
    }
    if !team && direct_browser(state.config.listen, peer, headers, post) {
        return Some(BrowserAccess::Local);
    }
    if !no_auth {
        return Some(BrowserAccess::Remote);
    }
    // Only an explicitly configured extra host can retain the no-auth remote file path.
    if !post || export {
        return None;
    }
    let host = headers
        .get(header::HOST)?
        .to_str()
        .ok()?
        .parse::<Authority>()
        .ok()?;
    let name = host.host().trim_matches(['[', ']']);
    if name.eq_ignore_ascii_case("localhost")
        || name
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback())
    {
        return None;
    }
    state
        .config
        .extra_hosts
        .iter()
        .any(|extra| extra.eq_ignore_ascii_case(name))
        .then_some(BrowserAccess::Remote)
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

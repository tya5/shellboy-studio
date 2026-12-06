//! Direct browser-to-Studio locality. Authentication and owner locality are separate.
use axum::http::{HeaderMap, header, uri::Authority};
use std::net::SocketAddr;

pub(crate) fn direct_browser(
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

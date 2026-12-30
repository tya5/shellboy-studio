//! shellboy-studio bridge: a thin client of the Shellboy owner's public RPC that serves
//! browsers over HTTP and WebSocket. See `docs/design/architecture.md` and
//! `docs/design/bridge.md`.
//!
//! Layers in this crate: `owner` (the only way to reach the owner), `events` (the single
//! `events.wait` loop), `hub` (bounded fan-out of hints to tabs), `live` (bounded copy of unsaved model text), `allowlist`, `envelope`
//! (browser frames), `auth`, `server`/`ws` (HTTP and WebSocket) and `seam` (the places
//! that await exact published Core tag validation).

pub mod allowlist;
pub mod apps;
mod artifact_content;
pub mod assets;
pub mod auth;
mod composer_images;
pub mod diagnostics;
pub mod docs_source;
mod enrolled;
pub mod envelope;
pub mod events;
mod file_links;
pub mod home_contract;

pub mod hub;
pub mod launcher;
mod local_browser;
mod locations;
mod markdown_image;
mod paired_picker;
#[doc(hidden)]
pub mod startup_attempt;
mod thread_export;

mod home_selection;
mod layout_files;
pub mod live;
mod login_startup;
pub mod owner;
mod page_reads;
pub mod process;
pub mod release_notice;
pub mod seam;
pub mod server;
mod studio_files;
mod themes;
pub mod ws_limits {
    pub use crate::ws::{MAX_SERVER_FRAME_BYTES, SESSION_IN_FLIGHT, SESSION_QUEUE};
}
mod ws;

#[cfg(unix)]
mod team_socket;

#[cfg(unix)]
pub mod team;

#[cfg(unix)]
pub mod team_oidc;

/// The one test hang guard (#565), shared with the integration tests.
#[cfg(test)]
#[path = "../tests/common/hang.rs"]
pub(crate) mod test_hang;

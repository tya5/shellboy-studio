//! Desktop rescue state is separate from the main owner's lifecycle.
use serde::{Deserialize, Serialize};
use std::{path::PathBuf, sync::Arc};
use tokio::sync::{mpsc, watch};
use tokio_util::sync::CancellationToken;

#[derive(Clone)]
pub struct Control {
    pub requests: mpsc::Sender<Request>,
    pub state: watch::Receiver<State>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Request {
    Open,
    Close { session: String },
    List,
    Delete { kind: Kind, name: String },
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Export,
    Folder,
}

#[derive(Debug, Clone, Serialize)]
pub struct Entry {
    pub kind: Kind,
    pub name: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct State {
    pub starting: bool,
    pub closing: bool,
    pub session: Option<String>,
    pub thread: Option<String>,
    pub problem: Option<String>,
    pub entries: Option<Vec<Entry>>,
    pub storage_problem: Option<String>,
    #[serde(skip)]
    pub scope: Option<Arc<Scope>>,
}

pub struct Scope {
    pub data: PathBuf,
    pub welcome: shellboy::ipc::Welcome,
    pub hub: Arc<crate::hub::Hub>,
    pub cancel: CancellationToken,
}

impl std::fmt::Debug for Scope {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RescueScope")
            .field("instance", &self.welcome.instance_id)
            .finish_non_exhaustive()
    }
}

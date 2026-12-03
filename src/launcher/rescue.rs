//! Launcher-owned rescue session, never a selection of the bridge's primary owner.
use serde::Serialize;
use tokio::sync::{mpsc, watch};

pub(crate) const MAX_MESSAGE: usize = 8 * 1024;

#[derive(Debug, Clone)]
pub struct Control {
    pub(crate) requests: mpsc::Sender<Request>,
    pub(crate) state: watch::Receiver<State>,
}

pub(crate) enum Request {
    Open { facts: String },
    Send { generation: u64, text: String },
    Close { generation: u64 },
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    #[default]
    Closed,
    Starting,
    Ready,
    Stopping,
    Failed,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct State {
    pub(crate) generation: u64,
    pub(crate) phase: Phase,
    pub(crate) waiting: bool,
    pub(crate) problem: Option<Problem>,
    pub(crate) messages: Vec<Message>,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Problem {
    OwnerUnavailable,
    ReplyUnconfirmed,
    ShutdownUnconfirmed,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct Message {
    pub(crate) sequence: u64,
    pub(crate) human: bool,
    pub(crate) text: String,
    pub(crate) truncated: bool,
}

impl State {
    // Bounded view only. The rescue owner retains the complete Thread in its profile.
    pub(crate) fn append(&mut self, mut message: Message) {
        const VISIBLE_MESSAGES: usize = 16;
        message.sequence = self.messages.last().map_or(1, |last| last.sequence + 1);
        if self.messages.len() == VISIBLE_MESSAGES {
            self.messages.remove(0);
        }
        self.messages.push(message);
    }
}

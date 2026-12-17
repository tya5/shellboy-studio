//! Operation allowlist (M1). One exhaustive `match`, not a registry: a new Shellboy
//! `Command` variant does not compile until someone decides whether the UI offers it.
use shellboy::protocol::{Command, Deliver, LayerArgs, StorageCategory};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
    Read,
    Mutation,
    Denied,
}

fn nonempty(text: &str) -> bool {
    !text.trim().is_empty()
}

fn named_layer(args: &LayerArgs) -> bool {
    args.thread_id.as_deref().is_none_or(nonempty) && args.owner.as_deref().is_some_and(nonempty)
}

fn layer_source_write(args: &LayerArgs) -> bool {
    args.id.as_deref().is_some_and(nonempty)
        && args.order.is_none()
        && matches!((&args.file, &args.text), (Some(value), None) | (None, Some(value)) if nonempty(value))
}

pub fn access(command: &Command) -> Access {
    match command {
        Command::ScheduleList(args) | Command::ServiceList(args)
            if args.thread_id.as_ref().is_some_and(|id| !id.is_empty()) => Access::Read,
        Command::ContextList(args)
            if args.thread_id.as_ref().is_some_and(|id| !id.is_empty()) => Access::Read,
        Command::ScheduleList(..) | Command::ServiceList(..) | Command::ContextList(..) => Access::Denied,
        Command::ScheduleEnable(..) | Command::ScheduleDisable(..) | Command::ScheduleRemove(..)
        | Command::ServiceStart(..) | Command::ServiceStop(..) => Access::Mutation,
        Command::ThreadGet(args) if args.include_execution => Access::Denied,
        Command::MessageList(args) if args.include_change_cursor => Access::Denied,
        Command::Status(..)
        | Command::ModelList(..)
        | Command::ThreadList(..)
        | Command::ThreadActive(..)
        | Command::ThreadGet(..)
        | Command::RunGet(..)
        | Command::TurnGet(..)
        | Command::MessageGet(..)
        | Command::MessageRecipients(..)
        | Command::MessageList(..)
        | Command::ShellList(..)
        | Command::ShellGet(..)
        | Command::ShellRead(..)
        | Command::ArtifactList(..)
        | Command::ArtifactGet(..)
        | Command::HistoryList(..)
        | Command::HistoryRead(..)
        | Command::OperationGet(..)
        // Analytics and Settings: saved facts only, no provider request and no receipt.
        | Command::UsageGet(..)
        | Command::CompactList(..)
        | Command::IndexStatus(..)
        | Command::StorageStatus(..)
        // Branches view.
        | Command::ThreadBranches(..) => Access::Read,
        Command::ConversationObserve(..) => Access::Denied,
        Command::LayerList(args) if args.thread_id.as_deref().is_none_or(nonempty) && (1..=50).contains(&args.limit) => Access::Read,
        Command::LayerRead(args) if nonempty(&args.expected_path) && nonempty(&args.id)
            && args.thread_id.as_deref().is_none_or(nonempty)
            && (if args.launch_provided { args.thread_id.is_none() && args.owner.as_deref() == Some("launch") && args.registration_id.is_none() }
            else if args.registration_id.is_some() { args.owner.as_deref().is_some_and(nonempty) }
            else { args.thread_id.is_some() && args.id == "agents" && args.owner.as_deref().is_none_or(|owner| owner == "user") }) => Access::Read,
        Command::LayerAdd(args) if args.thread_id.is_none() && args.owner.is_none() && args.registration_id.is_none()
            && args.enabled.is_none() && layer_source_write(args) => Access::Mutation,
        Command::LayerUpdate(args) if named_layer(args) && args.registration_id.is_none()
            && args.id.as_deref().is_some_and(nonempty) && args.order.is_none()
            && (if args.enabled.is_some() { args.file.is_none() && args.text.is_none() }
                else { args.thread_id.is_none() && args.owner.as_deref() != Some("launch") && layer_source_write(args) }) => Access::Mutation,
        Command::LayerRemove(args) if args.thread_id.is_none() && named_layer(args)
            && args.registration_id.as_deref().is_some_and(nonempty) && args.id.as_deref().is_some_and(nonempty)
            && args.file.is_none() && args.text.is_none() && args.order.is_none() && args.enabled.is_none() => Access::Mutation,
        Command::DocsSourceList(..) => Access::Read,
        Command::DocsSourceAdd(..) => Access::Mutation,
        Command::DocsSourceRemove(args) if args.expected_path.as_ref().is_some_and(|path| !path.is_empty()) => Access::Mutation,
        Command::DocsSourceRemove(..) => Access::Denied,
        Command::MessageSend(args) if args.deliver != Deliver::Next => Access::Denied,
        Command::ThreadCreate(..)
        | Command::MessageSend(..)
        | Command::RunStop(..)
        | Command::TurnInterrupt(..)
        | Command::MessageCancel(..)
        | Command::RunRetry(..)
        | Command::ThreadArchive(..)
        // Branches view. A rewind is shown as a dry run first (`dry_run`).
        | Command::ThreadFork(..)
        | Command::ThreadRewind(..)
        | Command::ThreadUnarchive(..) => Access::Mutation,
        // Moving a Thread, and nothing else `thread.set` can do. Needs an owner newer than the pin.
        #[cfg(feature = "next-shellboy")]
        Command::ThreadSet(args) if only_parent(args) || only_model(args) || only_title(args) || only_cwd(args) => Access::Mutation,
        // Settings. The owner redacts what it returns and refuses what it can't accept. Apps
        // have no way to reach these: `apps.call` has its own list.
        #[cfg(feature = "next-shellboy")]
        Command::ConfigGet(..) => Access::Read,
        // The long-thread reader (#268): a positional window of the selected path. Read only.
        #[cfg(feature = "next-shellboy")]
        Command::HistoryWindow(..) => Access::Read,
        Command::HistoryPendingCohort(args) if nonempty(&args.thread_id) => Access::Read,
        Command::HistoryPendingCohort(..) => Access::Denied,
        #[cfg(feature = "next-shellboy")]
        Command::ConfigSet(..) => Access::Mutation,
        // First-run connection setup (#269). One model-list GET, no state change on the owner.
        #[cfg(feature = "next-connection-setup")]
        Command::ConnectionTest(args) if args.connection.is_some() => Access::Mutation,
        #[cfg(feature = "next-connection-setup")]
        Command::ConnectionTest(..) => Access::Read,
        // Tags (#222 stage 3). `thread.tag` changes only tag rows; `thread.tags` lists names, no counts.
        #[cfg(feature = "next-tags")]
        Command::ThreadTags(..) => Access::Read,
        #[cfg(feature = "next-tags")]
        Command::ThreadTag(..) => Access::Mutation,
        Command::AttachmentList(args)
            if args.thread_id.as_ref().is_some_and(|id| !id.is_empty())
                && (1..=200).contains(&args.limit) => Access::Read,
        Command::AttachmentList(..) => Access::Denied,
        Command::AttachmentRemove(args) if args.thread_id.as_ref().is_some_and(|id| !id.trim().is_empty())
            && !args.attachment_id.trim().is_empty() => Access::Mutation,
        Command::StorageCollect(args) if matches!(args.category, Some(StorageCategory::Raw | StorageCategory::ManagedImages)) => Access::Mutation,
        Command::IndexShrink(args) => if args.dry_run { Access::Read } else { Access::Mutation },
        Command::IndexRemove(args) if !args.space_id.trim().is_empty() => {
            if args.dry_run { Access::Read } else { Access::Mutation }
        }
        Command::AttachmentAdd(args) if args.thread_id.as_ref().is_some_and(|id| !id.is_empty()) &&
            args.paths.len() == 1 && std::path::Path::new(&args.paths[0]).is_absolute() => Access::Mutation,

        // The distinct working directories, assumed to read like `thread.tags`.
        #[cfg(feature = "next-cwds")]
        Command::ThreadCwds(..) => Access::Read,
        // The key is write-only: the owner never returns it. Nothing here logs arguments.
        #[cfg(feature = "next-connection-setup")]
        Command::CredentialsSet(..) | Command::CredentialsClear(..) => Access::Mutation,
        Command::MessageReply(..)
        | Command::ShellStop(..)
        | Command::ShellBackground(..) => Access::Mutation,
        Command::ThreadDeletePreview(args) if !args.thread_id.is_empty() && !args.descendants && args.preview_marker.is_none() => Access::Read,
        Command::ThreadDelete(args) if !args.thread_id.is_empty() && !args.descendants && args.preview_marker.as_ref().is_some_and(|m| m.thread_count == 1 && m.ids_hash.len() == 64 && m.ids_hash.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())) => Access::Mutation,
        Command::ThreadPrune(args) if args.thread_id.as_deref().is_some_and(|id| !id.trim().is_empty())
            && args.before_node_id.is_none() => match (args.dry_run, args.preview_marker.as_deref()) {
                (true, None) => Access::Read,
                (false, Some(marker)) if marker.len() == 64 && marker.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()) => Access::Mutation,
                _ => Access::Denied,
            },
        Command::ThreadPrune(..) => Access::Denied,
        Command::ThreadDeleteSetPreview(..) => Access::Read,
        Command::ThreadDeleteSet(args) if args.preview_marker.thread_count as usize == args.thread_ids.len() && args.preview_marker.ids_hash.len() == 64 && args.preview_marker.ids_hash.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()) => Access::Mutation,
        Command::ThreadDeleteSet(..) => Access::Denied,
        // Core's id.resolve is CLI-only; the browser never receives this identity lookup.
        Command::MessageAsk(args) if args.thread_id.as_deref().is_some_and(|id| !id.trim().is_empty())
            && args.to.is_none() && args.answer_schema.is_none() && args.deliver == Deliver::Next => Access::Mutation,
        Command::MessageAsk(..)
        | Command::MessagePending(..)
        | Command::MessageIgnore(..)

        | Command::RunList(..)
        | Command::TurnList(..)
        | Command::IdResolve(..) => Access::Denied,
        // `events.wait` is bridge-internal (one shared long-poll). The rest has no UI yet.
        Command::OwnerShutdown(args) if !args.instance_id.is_empty() => Access::Mutation,
        Command::ShellWrite(..)
        | Command::ShellEof(..)
        | Command::OwnerShutdown(..)
        | Command::ThreadDelete(..)
        | Command::ThreadDeletePreview(..)
        | Command::ThreadSet(..)
        | Command::Wait(..)
        | Command::EventsWait(..)
        | Command::HistorySearch(..)
        | Command::HistoryRelations(..)
        | Command::ArtifactAdd(..)
        | Command::ArtifactUpdate(..)
        | Command::ArtifactRemove(..)
        | Command::AttachmentAdd(..)
        | Command::AttachmentRemove(..)
        | Command::CompactPreview(..)
        | Command::Compact(..)
        | Command::ContextEdit(..)
        | Command::ScheduleAdd(..)
        | Command::ScheduleSet(..)
        | Command::IndexPreview(..)
        | Command::IndexBackfill(..)
        | Command::IndexRetry(..)
        | Command::IndexRebuild(..)
        | Command::IndexProbe(..)

        | Command::DocsSourceGet(..)
        | Command::DocsSourceUpdate(..)
        | Command::StorageCollect(..)
        | Command::IndexRemove(..)
        | Command::ConfigAdopt(..)
        | Command::LayerRead(..)
        | Command::LayerAdd(..)
        | Command::LayerGet(..)
        | Command::LayerList(..)
        | Command::LayerRemove(..)
        | Command::LayerUpdate(..) => Access::Denied,
        #[cfg(feature = "next-shellboy")]
        Command::ThreadSize(args) if nonempty(&args.thread_id) => Access::Read,
        #[cfg(feature = "next-shellboy")]
        Command::ThreadSize(..) => Access::Denied,
        #[cfg(feature = "next-shellboy")]
        Command::DraftImage(args) if crate::composer_images::uuid(&args.draft_id)
            && !matches!(args.action, shellboy::protocol::DraftImageAction::Release { .. }) => Access::Mutation,
        #[cfg(feature = "next-shellboy")]
        Command::DraftSubmit(args) if args.deliver == Deliver::Next && crate::composer_images::submit_scope(args) => Access::Mutation,
        #[cfg(feature = "next-shellboy")]
        Command::DraftImage(..)
        | Command::DraftSave(..)
        | Command::DraftGet(..)
        | Command::DraftRestore(..)
        | Command::DraftSubmit(..)
        | Command::HistoryRecall(..)
        | Command::HistoryReceived(..)
        | Command::ThreadImport(..)
        | Command::HistoryExport(..)
        | Command::FileRead(..)
        | Command::ServiceAdd(..)
        | Command::ServiceGet(..)
        | Command::ServiceSet(..)
        | Command::ServiceEndpoint(..)
        | Command::ServiceRemove(..)
        | Command::ContextAdd(..)
        | Command::ContextGet(..)
        | Command::ContextSet(..)
        | Command::ContextRemove(..)
        | Command::DraftList(..)
        | Command::OperationCancel(..)
        | Command::AgentProcessIssue(..)
        | Command::AgentProcessRetire(..)
        | Command::AgentTurnWait(..)
        | Command::AgentTurnAppend(..)
        | Command::AgentTurnFinish(..)
        | Command::AgentTurnStart(..)
        | Command::AgentBackgroundReport(..)
        | Command::OutputsWindow(..)
        | Command::AgentCheckFinish(..)
        | Command::AttachmentReload(..) => Access::Denied,
    }
}

#[cfg(feature = "next-shellboy")]
fn only_parent(args: &shellboy::protocol::ThreadSetArgs) -> bool {
    let mut rest = args.clone();
    rest.thread_id = None;
    let has_parent = rest.parent_thread_id.take().is_some();
    has_parent && rest == Default::default()
}

#[cfg(feature = "next-shellboy")]
fn only_model(args: &shellboy::protocol::ThreadSetArgs) -> bool {
    let mut rest = args.clone();
    if rest.thread_id.as_deref().is_none_or(str::is_empty) {
        return false;
    }
    rest.thread_id = None;
    let has_change = rest.model.take().is_some()
        | rest.connection.take().is_some()
        | rest.effort.take().is_some()
        | rest.auto_compact_at.take().is_some()
        | rest.agents.take().is_some()
        | rest.max_tokens.take().is_some()
        | rest.auto_compact_target_percent.take().is_some()
        | rest.summary_max_chars.take().is_some()
        | rest.spill.take().is_some();
    has_change && rest == Default::default()
}

#[cfg(feature = "next-shellboy")]
fn only_cwd(args: &shellboy::protocol::ThreadSetArgs) -> bool {
    let mut rest = args.clone();
    if rest.thread_id.as_deref().is_none_or(str::is_empty) {
        return false;
    }
    rest.thread_id = None;
    rest.cwd.take().is_some() && rest == Default::default()
}

#[cfg(feature = "next-shellboy")]
fn only_title(args: &shellboy::protocol::ThreadSetArgs) -> bool {
    let mut rest = args.clone();
    if rest.thread_id.as_deref().is_none_or(str::is_empty) {
        return false;
    }
    rest.thread_id = None;
    let title = rest.title.take().is_some();
    title && rest == Default::default()
}

//! Single admission owner. The managed child supplies its instance ID on stdout.
//! The observer dispatches candidates on its existing retry cadence without
//! blocking the admission inbox. Bridge cancellation ends the owner.
use crate::hub::Hub;
use shellboy::app::startup_stage::Record;
use tokio::sync::{mpsc, oneshot};
use tokio_util::sync::CancellationToken;
#[cfg_attr(
    not(any(
        test,
        target_os = "macos",
        windows,
        all(target_os = "linux", feature = "linux-desktop")
    )),
    expect(dead_code, reason = "no managed launcher in this build")
)]
pub(crate) enum Event {
    Starting(uuid::Uuid),
    Ready,
    Exited,
}

enum Request {
    #[cfg_attr(
        not(any(
            test,
            target_os = "macos",
            windows,
            all(target_os = "linux", feature = "linux-desktop")
        )),
        expect(dead_code, reason = "no managed launcher in this build")
    )]
    Lifecycle(Event, oneshot::Sender<()>),
    SampleStart(oneshot::Sender<Option<u64>>),
    Sampled {
        generation: u64,
        record: Option<Box<Record>>,
    },
}

#[derive(Clone)]
pub struct Input(mpsc::Sender<Request>);

impl Input {
    #[cfg_attr(
        not(any(
            test,
            target_os = "macos",
            windows,
            all(target_os = "linux", feature = "linux-desktop")
        )),
        expect(dead_code, reason = "no managed launcher in this build")
    )]
    pub(crate) async fn send(&self, event: Event) {
        let (done, reply) = oneshot::channel();
        if self.0.send(Request::Lifecycle(event, done)).await.is_ok() {
            let _ = reply.await;
        }
    }

    async fn generation(&self) -> Option<u64> {
        let (start, reply) = oneshot::channel();
        self.0.send(Request::SampleStart(start)).await.ok()?;
        reply.await.ok().flatten()
    }

    pub(crate) async fn sample(&self, read: impl std::future::Future<Output = Option<Record>>) {
        let Some(generation) = self.generation().await else {
            return;
        };
        let record = read.await.map(Box::new);
        let _ = self.0.send(Request::Sampled { generation, record }).await;
    }
}

pub struct Admission(mpsc::Receiver<Request>);

impl Admission {
    #[cfg_attr(
        not(any(
            test,
            target_os = "macos",
            windows,
            all(target_os = "linux", feature = "linux-desktop")
        )),
        expect(dead_code, reason = "no managed launcher in this build")
    )]
    pub(crate) fn channel() -> (Input, Self) {
        let (send, receive) = mpsc::channel(1);
        (Input(send), Self(receive))
    }

    pub async fn run(mut self, hub: &Hub, cancel: &CancellationToken) {
        let mut last_generation = 0;
        let mut active = None;
        loop {
            let request = tokio::select! {
                _ = cancel.cancelled() => return,
                request = self.0.recv() => match request { Some(request) => request, None => return },
            };
            match request {
                Request::Lifecycle(event, done) => {
                    match event {
                        Event::Starting(instance_id) => {
                            last_generation += 1;
                            active = Some((last_generation, instance_id));
                        }
                        Event::Ready | Event::Exited => {
                            active = None;
                            hub.startup_progress(None);
                        }
                    }
                    let _ = done.send(());
                }
                Request::SampleStart(start) => {
                    let _ = start.send(active.map(|(generation, _)| generation));
                }
                Request::Sampled { generation, record } => {
                    if let Some((current, instance_id)) = active
                        && generation == current
                    {
                        hub.startup_progress(
                            record
                                .filter(|record| record.instance_id == instance_id)
                                .map(|record| project(&record)),
                        );
                    }
                }
            }
        }
    }
}

fn project(record: &Record) -> serde_json::Value {
    serde_json::json!({
        "version": record.version,
        "instance_id": record.instance_id,
        "stage": record.stage,
        "stage_started_at_ms": record.stage_started_at_ms,
        "last_progress_at_ms": record.last_progress_at_ms,
        "interruption": record.interruption,
        "migration": record.migration,
        "work": record.work,
        "settlement": record.settlement,
        "previous_stage_ms": record.previous_stage_ms,
        "previous_migration_ms": record.previous_migration_ms,
        "estimated_fraction_done": record.estimated_fraction_done,
        "estimated_remaining_ms": record.estimated_remaining_ms,
        "estimate_source": record.estimate_source,
    })
}

#[cfg(test)]
pub(crate) struct ProgressTestDir(std::path::PathBuf);

#[cfg(test)]
impl ProgressTestDir {
    pub(crate) fn new() -> Self {
        let path = std::env::temp_dir().join(format!("studio-progress-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&path).unwrap();
        Self(path)
    }

    pub(crate) fn path(&self) -> &std::path::Path {
        &self.0
    }
}

#[cfg(test)]
impl Drop for ProgressTestDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record() -> Record {
        serde_json::from_value(serde_json::json!({
            "version": 1, "instance_id": "496caedd-7126-4ed9-b5e7-75d20a9ecd76",
            "stage": "database_quick_check", "stage_started_at_ms": 1000,
            "last_progress_at_ms": 2000, "interruption": "restart_read_only_check"
        }))
        .unwrap()
    }

    #[tokio::test]
    async fn no_starting_announcement_keeps_rich_sampling_disabled() {
        let hub = Hub::new();
        let cancel = CancellationToken::new();
        let (input, admission) = Admission::channel();
        let stages = hub.startup_stages();
        let exercise = async {
            input
                .sample(async { panic!("must not read without an announced identity") })
                .await;
            input.send(Event::Ready).await;
            assert!(!stages.has_changed().unwrap());
            cancel.cancel();
        };
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            tokio::join!(admission.run(&hub, &cancel), exercise);
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn lifecycle_retires_bridge_progress_before_an_outstanding_read_returns() {
        let hub = Hub::new();
        let cancel = CancellationToken::new();
        let (input, admission) = Admission::channel();
        let mut published = hub.startup_stages();
        let exercise = async {
            input.send(Event::Starting(uuid::Uuid::nil())).await;
            input.sample(async { Some(record()) }).await;
            input.send(Event::Exited).await;
            assert!(!published.has_changed().unwrap());
            for terminal in [Event::Ready, Event::Exited] {
                input.send(Event::Starting(record().instance_id)).await;
                input.sample(async { Some(record()) }).await;
                published.changed().await.unwrap();
                assert!(published.borrow_and_update().1.is_some());
                let (started, reading) = oneshot::channel();
                let (finish, release) = oneshot::channel();
                let read = input.sample(async {
                    started.send(()).unwrap();
                    release.await.unwrap();
                    Some(record())
                });
                let retire = async {
                    reading.await.unwrap();
                    input.send(terminal).await;
                    assert!(published.borrow_and_update().1.is_none());
                    input.send(Event::Starting(record().instance_id)).await;
                    finish.send(()).unwrap();
                };
                tokio::join!(read, retire);
                input.send(Event::Exited).await;
                assert!(!published.has_changed().unwrap());
            }
            cancel.cancel();
        };
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            tokio::join!(admission.run(&hub, &cancel), exercise);
        })
        .await
        .expect("bridge must retire while the sample is held");
    }
}

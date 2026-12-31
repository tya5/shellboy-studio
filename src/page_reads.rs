//! The files a page loads by itself: App files, artifact previews, message images, layout files and
//! the file a viewer App opens. The page asks for each once, so a read that finds every shared
//! permit taken waits for one instead of being refused (Studio issue 728). A person's press does not
//! wait here: it keeps its immediate answer.
use axum::http::StatusCode;
use std::{sync::Arc, time::Duration};
use tokio::{
    sync::{OwnedSemaphorePermit, Semaphore},
    time::{Instant, timeout_at},
};
use tokio_util::sync::CancellationToken;

/// The longest a page's own load waits for its permit. An image read spends its wait and its read
/// from this one budget.
pub(crate) const PAGE_READ: Duration = Duration::from_secs(10);

/// Loads that may wait at once: a layout document has at most 64 nodes, so one page opens at most
/// 64 App slots together. One more is refused, as all were before.
const MAX_WAITING: usize = 64;

/// The bridge's shared call permits, as a page's own loads take them.
#[derive(Clone)]
pub struct PageReads {
    global: Arc<Semaphore>,
    places: Arc<Semaphore>,
    cancel: CancellationToken,
}

impl PageReads {
    pub(crate) fn new(global: Arc<Semaphore>, cancel: CancellationToken) -> Self {
        Self {
            global,
            places: Arc::new(Semaphore::new(MAX_WAITING)),
            cancel,
        }
    }

    /// One shared permit, in the order asked. The wait ends with the permit, with `until` (504), or
    /// with the bridge (503). Dropping the request, as the server does when its page leaves, gives
    /// its place back.
    pub(crate) async fn permit(&self, until: Instant) -> Result<OwnedSemaphorePermit, StatusCode> {
        let _place = self
            .places
            .try_acquire()
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        tokio::select! {
            biased;
            _ = self.cancel.cancelled() => Err(StatusCode::SERVICE_UNAVAILABLE),
            permit = timeout_at(until, self.global.clone().acquire_owned()) => permit
                .map_err(|_| StatusCode::GATEWAY_TIMEOUT)?
                .map_err(|_| StatusCode::SERVICE_UNAVAILABLE),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::extract::Path;
    use futures_util::{FutureExt, future::join_all};
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        sync::mpsc,
    };

    fn taken() -> (PageReads, OwnedSemaphorePermit, CancellationToken) {
        let global = Arc::new(Semaphore::new(1));
        let held = global.clone().try_acquire_owned().unwrap();
        let cancel = CancellationToken::new();
        (PageReads::new(global, cancel.clone()), held, cancel)
    }

    #[tokio::test(start_paused = true)]
    async fn a_wait_ends_with_its_time_or_with_the_bridge() {
        let (reads, _held, cancel) = taken();
        assert_eq!(
            reads.permit(Instant::now() + PAGE_READ).await.unwrap_err(),
            StatusCode::GATEWAY_TIMEOUT
        );
        let mut waiting = Box::pin(reads.permit(Instant::now() + PAGE_READ));
        assert!(waiting.as_mut().now_or_never().is_none());
        cancel.cancel();
        assert_eq!(
            waiting.now_or_never().unwrap().unwrap_err(),
            StatusCode::SERVICE_UNAVAILABLE
        );
    }

    #[tokio::test(start_paused = true)]
    async fn the_places_are_bounded_and_a_page_that_leaves_gives_its_place_back() {
        let (reads, held, _cancel) = taken();
        let until = Instant::now() + PAGE_READ;
        let mut waiting: Vec<_> = (0..MAX_WAITING)
            .map(|_| Box::pin(reads.permit(until)))
            .collect();
        for wait in &mut waiting {
            assert!(wait.as_mut().now_or_never().is_none());
        }
        assert_eq!(
            reads.permit(until).now_or_never().unwrap().unwrap_err(),
            StatusCode::SERVICE_UNAVAILABLE
        );
        // The first in line leaves; its turn goes to the ones behind it, and its place to a new load.
        drop(waiting.remove(0));
        waiting.push(Box::pin(reads.permit(until)));
        assert!(
            waiting
                .last_mut()
                .unwrap()
                .as_mut()
                .now_or_never()
                .is_none()
        );
        drop(held);
        let served = join_all(
            waiting
                .into_iter()
                .map(|wait| async { drop(wait.await.unwrap()) }),
        );
        assert_eq!(served.await.len(), MAX_WAITING);
    }

    /// Tells the test that a load's handler is gone, answered or dropped by the server.
    struct Gone(mpsc::UnboundedSender<String>, String);
    impl Drop for Gone {
        fn drop(&mut self) {
            let _ = self.0.send(format!("{} gone", self.1));
        }
    }

    #[tokio::test]
    async fn a_client_that_disconnects_while_waiting_gives_its_place_to_the_next_load() {
        let (reads, held, _cancel) = taken();
        // Past the hang guard, so no wait here ends with its time.
        let until = Instant::now() + PAGE_READ * 100;
        let (tell, mut told) = mpsc::unbounded_channel();
        let served = reads.clone();
        let app = axum::Router::new().route(
            "/{name}",
            axum::routing::get(move |Path(name): Path<String>| {
                let (served, tell) = (served.clone(), tell.clone());
                async move {
                    // Declared first, so dropped last: the place is back before the test is told.
                    let _gone = Gone(tell.clone(), name.clone());
                    let mut wait = Box::pin(served.permit(until));
                    let permit = match wait.as_mut().now_or_never() {
                        Some(answer) => answer,
                        None => {
                            let _ = tell.send(format!("{name} waits"));
                            wait.await
                        }
                    };
                    permit.map(|_| name)
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async { axum::serve(listener, app).await });
        let load = async |name: &str| {
            let mut client = tokio::net::TcpStream::connect(addr).await.unwrap();
            let request =
                format!("GET /{name} HTTP/1.1\r\nhost: studio\r\nconnection: close\r\n\r\n");
            client.write_all(request.as_bytes()).await.unwrap();
            client
        };
        let answer = async |mut client: tokio::net::TcpStream| {
            let mut text = String::new();
            client.read_to_string(&mut text).await.unwrap();
            text
        };
        crate::test_hang::guard("the replacement load", async {
            // Every place but one is taken, and the first client takes that one.
            let mut others: Vec<_> = (1..MAX_WAITING)
                .map(|_| Box::pin(reads.permit(until)))
                .collect();
            for wait in &mut others {
                assert!(wait.as_mut().now_or_never().is_none());
            }
            let first = load("first").await;
            assert_eq!(told.recv().await.unwrap(), "first waits");
            let refused = answer(load("refused").await).await;
            assert!(refused.starts_with("HTTP/1.1 503"), "{refused}");
            assert_eq!(told.recv().await.unwrap(), "refused gone");
            drop(first);
            assert_eq!(told.recv().await.unwrap(), "first gone");
            let replacement = load("replacement").await;
            assert_eq!(told.recv().await.unwrap(), "replacement waits");
            drop(others);
            drop(held);
            let shown = answer(replacement).await;
            assert!(shown.starts_with("HTTP/1.1 200"), "{shown}");
            assert!(shown.ends_with("replacement"), "{shown}");
        })
        .await;
        server.abort();
    }
}

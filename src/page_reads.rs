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
    use futures_util::{FutureExt, future::join_all};

    fn taken() -> (PageReads, OwnedSemaphorePermit, CancellationToken) {
        let global = Arc::new(Semaphore::new(1));
        let held = global.clone().try_acquire_owned().unwrap();
        let cancel = CancellationToken::new();
        (PageReads::new(global, cancel.clone()), held, cancel)
    }

    #[tokio::test(start_paused = true)]
    async fn a_wait_ends_with_its_time_or_with_the_bridge() {
        let (reads, _held, cancel) = taken();
        let from = Instant::now();
        assert_eq!(
            reads.permit(from + PAGE_READ).await.unwrap_err(),
            StatusCode::GATEWAY_TIMEOUT
        );
        assert_eq!(from.elapsed(), PAGE_READ);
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

    #[tokio::test]
    async fn a_client_that_disconnects_while_waiting_gives_its_place_back() {
        use tokio::io::AsyncWriteExt;
        let (reads, _held, cancel) = taken();
        let served = reads.clone();
        let app = axum::Router::new().route(
            "/",
            axum::routing::get(move || {
                let served = served.clone();
                async move {
                    // Past the hang guard, so only the disconnect can give the place back.
                    let permit = served.permit(Instant::now() + PAGE_READ * 100).await;
                    permit.err().unwrap_or(StatusCode::OK)
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async { axum::serve(listener, app).await });
        let places = async |free: usize| {
            while reads.places.available_permits() != free {
                tokio::task::yield_now().await;
            }
        };
        let mut client = tokio::net::TcpStream::connect(addr).await.unwrap();
        client
            .write_all(b"GET / HTTP/1.1\r\nhost: studio\r\n\r\n")
            .await
            .unwrap();
        crate::test_hang::guard("the load to wait", places(MAX_WAITING - 1)).await;
        drop(client);
        crate::test_hang::guard("its place to come back", places(MAX_WAITING)).await;
        cancel.cancel();
        server.abort();
    }
}
